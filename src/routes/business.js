const router = require('express').Router();
const crypto = require('crypto');
const { z } = require('zod');
const { pool } = require('../db');
const { allow } = require('../middleware/auth');

const management = allow('MANAGEMENT');
const sales = allow('MANAGEMENT', 'SALES_SUPERVISOR');
const production = allow('MANAGEMENT', 'PRODUCTION_SUPERVISOR');

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function query(sql, params = []) {
    const [rows] = await pool.execute(sql, params);
    return rows;
}

async function insertRow(table, data) {
    // Table and column names are internal constants, never user input.
    const id = crypto.randomUUID();
    const columns = ['id', ...Object.keys(data)];
    const values = [id, ...Object.values(data)];
    const placeholders = columns.map(() => '?').join(', ');

    await pool.execute(
        `INSERT INTO ${table} (${columns.join(', ')})
         VALUES (${placeholders})`,
        values
    );

    const rows = await query(
        `SELECT * FROM ${table} WHERE id = ?`,
        [id]
    );

    return rows[0];
}

async function withTransaction(work) {
    const connection = await pool.getConnection();
    let transactionStarted = false;

    try {
        await connection.beginTransaction();
        transactionStarted = true;

        const result = await work(connection);

        await connection.commit();
        transactionStarted = false;

        return result;
    } catch (error) {
        if (transactionStarted) {
            await connection.rollback();
        }
        throw error;
    } finally {
        connection.release();
    }
}

// --------------------------------------------------
// PRODUCTS AND PRICES
// --------------------------------------------------

router.get('/products', async (req, res, next) => {
    try {
        const rows = await query(
            'SELECT * FROM products WHERE is_active = TRUE ORDER BY name'
        );
        res.json(rows);
    } catch (error) {
        next(error);
    }
});

router.post('/products', management, async (req, res, next) => {
    try {
        const body = z.object({
            name: z.string().min(1),
            unit: z.string().default('bag'),
            distributor_price: z.number().nonnegative(),
            inhouse_price: z.number().nonnegative()
        }).parse(req.body);

        const product = await insertRow('products', body);
        res.status(201).json(product);
    } catch (error) {
        next(error);
    }
});

router.patch('/products/:id/prices', management, async (req, res, next) => {
    try {
        const body = z.object({
            distributor_price: z.number().nonnegative(),
            inhouse_price: z.number().nonnegative()
        }).parse(req.body);

        const [result] = await pool.execute(
            `UPDATE products
             SET distributor_price = ?, inhouse_price = ?
             WHERE id = ?`,
            [
                body.distributor_price,
                body.inhouse_price,
                req.params.id
            ]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                message: 'Product not found'
            });
        }

        const rows = await query(
            'SELECT * FROM products WHERE id = ?',
            [req.params.id]
        );

        res.json(rows[0]);
    } catch (error) {
        next(error);
    }
});

// --------------------------------------------------
// SALES
// --------------------------------------------------

router.post('/sales', sales, async (req, res, next) => {
    try {
        const body = z.object({
            product_id: z.string().uuid(),
            sale_date: date,
            distributor_qty: z.number().nonnegative().default(0),
            inhouse_qty: z.number().nonnegative().default(0),
            giveaway_qty: z.number().nonnegative().default(0),
            remarks: z.string().optional()
        }).parse(req.body);

        const products = await query(
            'SELECT * FROM products WHERE id = ? AND is_active = TRUE',
            [body.product_id]
        );

        if (!products.length) {
            return res.status(404).json({
                message: 'Product not found'
            });
        }

        const product = products[0];

        const sale = await insertRow('sales', {
            product_id: body.product_id,
            sale_date: body.sale_date,
            distributor_qty: body.distributor_qty,
            inhouse_qty: body.inhouse_qty,
            giveaway_qty: body.giveaway_qty,
            distributor_price: product.distributor_price,
            inhouse_price: product.inhouse_price,
            remarks: body.remarks || null,
            created_by: req.user.id
        });

        res.status(201).json(sale);
    } catch (error) {
        next(error);
    }
});

router.get('/sales', sales, async (req, res, next) => {
    try {
        const conditions = [];
        const params = [];

        if (req.query.from) {
            conditions.push('s.sale_date >= ?');
            params.push(req.query.from);
        }

        if (req.query.to) {
            conditions.push('s.sale_date <= ?');
            params.push(req.query.to);
        }

        const where = conditions.length
            ? `WHERE ${conditions.join(' AND ')}`
            : '';

        const rows = await query(
            `SELECT
                s.*,
                p.name AS product_name,
                COALESCE(d.paid, 0) AS amount_deposited,
                s.expected_amount - COALESCE(d.paid, 0) AS difference
             FROM sales s
             JOIN products p ON p.id = s.product_id
             LEFT JOIN (
                SELECT sale_id, SUM(amount) AS paid
                FROM deposits
                GROUP BY sale_id
             ) d ON d.sale_id = s.id
             ${where}
             ORDER BY s.sale_date DESC, s.created_at DESC`,
            params
        );

        res.json(rows);
    } catch (error) {
        next(error);
    }
});

// --------------------------------------------------
// DEPOSITS AND RECONCILIATION
// --------------------------------------------------

router.post('/deposits', sales, async (req, res, next) => {
    try {
        const body = z.object({
            sale_id: z.string().uuid(),
            amount: z.number().positive(),
            payment_date: date,
            transaction_reference: z.string().optional(),
            proof_url: z.string().url().optional(),
            remarks: z.string().optional()
        }).parse(req.body);

        const sale = await query(
            'SELECT id FROM sales WHERE id = ?',
            [body.sale_id]
        );

        if (!sale.length) {
            return res.status(404).json({
                message: 'Sale not found'
            });
        }

        const deposit = await insertRow('deposits', {
            sale_id: body.sale_id,
            amount: body.amount,
            payment_date: body.payment_date,
            transaction_reference: body.transaction_reference || null,
            proof_url: body.proof_url || null,
            remarks: body.remarks || null,
            recorded_by: req.user.id
        });

        res.status(201).json(deposit);
    } catch (error) {
        next(error);
    }
});

router.get('/sales/:id/reconciliation', sales, async (req, res, next) => {
    try {
        const rows = await query(
            `SELECT
                s.id,
                s.expected_amount,
                COALESCE(SUM(d.amount), 0) AS amount_deposited,
                s.expected_amount - COALESCE(SUM(d.amount), 0) AS difference
             FROM sales s
             LEFT JOIN deposits d ON d.sale_id = s.id
             WHERE s.id = ?
             GROUP BY s.id, s.expected_amount`,
            [req.params.id]
        );

        if (!rows.length) {
            return res.status(404).json({
                message: 'Sale not found'
            });
        }

        res.json(rows[0]);
    } catch (error) {
        next(error);
    }
});

// --------------------------------------------------
// INVENTORY AND RAW MATERIALS
// --------------------------------------------------

router.get('/materials', production, async (req, res, next) => {
    try {
        const rows = await query(
            `SELECT
                m.*,
                m.opening_quantity +
                COALESCE(SUM(
                    CASE
                        WHEN sm.movement_type = 'RECEIPT'
                            THEN sm.quantity
                        WHEN sm.movement_type = 'ISSUE'
                            THEN -sm.quantity
                        ELSE sm.quantity
                    END
                ), 0) AS available_quantity
             FROM raw_materials m
             LEFT JOIN stock_movements sm
                ON sm.material_id = m.id
             GROUP BY
                m.id, m.name, m.unit, m.opening_quantity,
                m.minimum_quantity, m.created_at
             ORDER BY m.name`
        );

        res.json(rows);
    } catch (error) {
        next(error);
    }
});

router.post('/materials', management, async (req, res, next) => {
    try {
        const body = z.object({
            name: z.string().min(1),
            unit: z.string().min(1),
            opening_quantity: z.number().nonnegative().default(0),
            minimum_quantity: z.number().nonnegative().default(0)
        }).parse(req.body);

        const material = await insertRow('raw_materials', body);
        res.status(201).json(material);
    } catch (error) {
        next(error);
    }
});
// Update minimum stock level - Management only
router.patch('/materials/:id/minimum', management, async (req, res, next) => {
    try {
        const body = z.object({
            minimum_quantity: z.number().nonnegative()
        }).parse(req.body);

        const [result] = await pool.execute(
            `UPDATE raw_materials
             SET minimum_quantity = ?
             WHERE id = ?`,
            [body.minimum_quantity, req.params.id]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                message: 'Raw material not found'
            });
        }

        const rows = await query(
            'SELECT * FROM raw_materials WHERE id = ?',
            [req.params.id]
        );

        res.json({
            message: 'Minimum stock level updated successfully',
            material: rows[0]
        });
    } catch (error) {
        next(error);
    }
});

router.post('/stock/movements', production, async (req, res, next) => {
    try {
        const body = z.object({
            material_id: z.string().uuid(),
            movement_type: z.enum([
                'RECEIPT',
                'ISSUE',
                'ADJUSTMENT'
            ]),
            quantity: z.number().positive(),
            movement_date: date,
            reference: z.string().optional(),
            remarks: z.string().optional()
        }).parse(req.body);

        const movement = await withTransaction(async (connection) => {
            const [materials] = await connection.execute(
                'SELECT * FROM raw_materials WHERE id = ? FOR UPDATE',
                [body.material_id]
            );

            if (!materials.length) {
                throw Object.assign(
                    new Error('Material not found'),
                    { status: 404 }
                );
            }

            const [balances] = await connection.execute(
                `SELECT
                    ? + COALESCE(SUM(
                        CASE
                            WHEN movement_type = 'RECEIPT'
                                THEN quantity
                            WHEN movement_type = 'ISSUE'
                                THEN -quantity
                            ELSE quantity
                        END
                    ), 0) AS balance
                 FROM stock_movements
                 WHERE material_id = ?`,
                [
                    materials[0].opening_quantity,
                    body.material_id
                ]
            );

            if (
                body.movement_type === 'ISSUE' &&
                Number(balances[0].balance) < body.quantity
            ) {
                throw Object.assign(
                    new Error('Insufficient stock'),
                    { status: 400 }
                );
            }

            const id = crypto.randomUUID();

            await connection.execute(
                `INSERT INTO stock_movements (
                    id, material_id, movement_type, quantity,
                    movement_date, reference, remarks, created_by
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    id,
                    body.material_id,
                    body.movement_type,
                    body.quantity,
                    body.movement_date,
                    body.reference || null,
                    body.remarks || null,
                    req.user.id
                ]
            );

            const [rows] = await connection.execute(
                'SELECT * FROM stock_movements WHERE id = ?',
                [id]
            );

            return rows[0];
        });

        res.status(201).json(movement);
    } catch (error) {
        next(error);
    }
});

// --------------------------------------------------
// PRODUCTION
// --------------------------------------------------

router.post('/production', production, async (req, res, next) => {
    try {
        // The wage rate is deliberately NOT accepted from the client.
        // Management controls the rate through /production/wage-rate.
        const body = z.object({
            production_date: date,
            bags_produced: z.number().nonnegative(),
            remarks: z.string().optional(),
            materials_used: z.array(
                z.object({
                    material_id: z.string().uuid(),
                    quantity: z.number().positive()
                })
            ).default([])
        }).parse(req.body);

        const record = await withTransaction(async (connection) => {
            const [settings] = await connection.execute(
                `SELECT setting_value
                 FROM app_settings
                 WHERE setting_key = ?
                 FOR UPDATE`,
                ['production_wage_rate_per_100']
            );

            if (!settings.length) {
                throw Object.assign(
                    new Error('Production wage rate has not been configured by Management'),
                    { status: 400 }
                );
            }

            let settingValue = settings[0].setting_value;
            if (typeof settingValue === 'string') {
                settingValue = JSON.parse(settingValue);
            }

            const wageRate = Number(settingValue.rate);
            if (!Number.isFinite(wageRate) || wageRate < 0) {
                throw Object.assign(
                    new Error('Configured production wage rate is invalid'),
                    { status: 500 }
                );
            }

            const wage = Number(
                (body.bags_produced * wageRate / 100).toFixed(2)
            );

            const productionId = crypto.randomUUID();

            await connection.execute(
                `INSERT INTO production_records (
                    id, production_date, bags_produced,
                    wage_rate_per_100, wage_amount, remarks, created_by
                ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    productionId,
                    body.production_date,
                    body.bags_produced,
                    wageRate,
                    wage,
                    body.remarks || null,
                    req.user.id
                ]
            );

            for (const item of body.materials_used) {
                const [materials] = await connection.execute(
                    'SELECT * FROM raw_materials WHERE id = ? FOR UPDATE',
                    [item.material_id]
                );

                if (!materials.length) {
                    throw Object.assign(
                        new Error('Material not found'),
                        { status: 400 }
                    );
                }

                const [balances] = await connection.execute(
                    `SELECT
                        ? + COALESCE(SUM(
                            CASE
                                WHEN movement_type = 'RECEIPT' THEN quantity
                                WHEN movement_type = 'ISSUE' THEN -quantity
                                ELSE quantity
                            END
                        ), 0) AS balance
                     FROM stock_movements
                     WHERE material_id = ?`,
                    [
                        materials[0].opening_quantity,
                        item.material_id
                    ]
                );

                if (Number(balances[0].balance) < item.quantity) {
                    throw Object.assign(
                        new Error('Insufficient stock for production'),
                        { status: 400 }
                    );
                }

                await connection.execute(
                    `INSERT INTO production_material_usage (
                        id, production_id, material_id, quantity
                    ) VALUES (?, ?, ?, ?)`,
                    [
                        crypto.randomUUID(),
                        productionId,
                        item.material_id,
                        item.quantity
                    ]
                );

                await connection.execute(
                    `INSERT INTO stock_movements (
                        id, material_id, movement_type, quantity,
                        movement_date, remarks, created_by
                    ) VALUES (?, ?, 'ISSUE', ?, ?, ?, ?)`,
                    [
                        crypto.randomUUID(),
                        item.material_id,
                        item.quantity,
                        body.production_date,
                        `Production record ${productionId}`,
                        req.user.id
                    ]
                );
            }

            const [rows] = await connection.execute(
                'SELECT * FROM production_records WHERE id = ?',
                [productionId]
            );

            return {
                ...rows[0],
                materials_used: body.materials_used
            };
        });

        res.status(201).json(record);
    } catch (error) {
        next(error);
    }
});

router.get('/production', production, async (req, res, next) => {
    try {
        const rows = await query(
            `SELECT * FROM production_records
             ORDER BY production_date DESC, created_at DESC`
        );

        res.json(rows);
    } catch (error) {
        next(error);
    }
});

// --------------------------------------------------
// EXPENSES
// --------------------------------------------------

router.post('/expenses', management, async (req, res, next) => {
    try {
        const body = z.object({
            category: z.string().min(1),
            amount: z.number().positive(),
            expense_date: date,
            description: z.string().optional(),
            evidence_url: z.string().url().optional()
        }).parse(req.body);

        const expense = await insertRow('expenses', {
            category: body.category,
            amount: body.amount,
            expense_date: body.expense_date,
            description: body.description || null,
            evidence_url: body.evidence_url || null,
            recorded_by: req.user.id
        });

        res.status(201).json(expense);
    } catch (error) {
        next(error);
    }
});

router.get('/expenses', management, async (req, res, next) => {
    try {
        const rows = await query(
            `SELECT * FROM expenses
             ORDER BY expense_date DESC, created_at DESC`
        );

        res.json(rows);
    } catch (error) {
        next(error);
    }
});
// --------------------------------------------------
// LOANS AND REPAYMENTS
// --------------------------------------------------

router.post('/loans', management, async (req, res, next) => {
    try {
        const body = z.object({
            lender: z.string().min(1),
            description: z.string().optional(),
            principal_amount: z.number().positive(),
            interest_rate: z.number().nonnegative().default(0),
            start_date: date,
            due_date: date.optional()
        }).parse(req.body);

        const loan = await insertRow('loans', {
            lender: body.lender,
            description: body.description || null,
            principal_amount: body.principal_amount,
            interest_rate: body.interest_rate,
            start_date: body.start_date,
            due_date: body.due_date || null,
            created_by: req.user.id
        });

        res.status(201).json(loan);
    } catch (error) {
        next(error);
    }
});

router.get('/loans', management, async (req, res, next) => {
    try {
        const rows = await query(
            `SELECT
                l.*,
                GREATEST(
                    l.principal_amount -
                    COALESCE(r.total_principal_paid, 0),
                    0
                ) AS outstanding_principal,
                COALESCE(r.total_principal_paid, 0)
                    AS total_principal_paid,
                COALESCE(r.total_interest_paid, 0)
                    AS total_interest_paid
             FROM loans l
             LEFT JOIN (
                SELECT
                    loan_id,
                    SUM(principal_paid) AS total_principal_paid,
                    SUM(interest_paid) AS total_interest_paid
                FROM loan_repayments
                GROUP BY loan_id
             ) r ON r.loan_id = l.id
             ORDER BY l.created_at DESC`
        );

        res.json(rows);
    } catch (error) {
        next(error);
    }
});

router.post('/loans/:id/repayments', management, async (req, res, next) => {
    try {
        const body = z.object({
            payment_date: date,
            principal_paid: z.number().nonnegative().default(0),
            interest_paid: z.number().nonnegative().default(0),
            payment_method: z.string().optional(),
            transaction_reference: z.string().optional(),
            proof_url: z.string().url().optional(),
            remarks: z.string().optional()
        }).refine(
            value => value.principal_paid + value.interest_paid > 0
        ).parse(req.body);

        const repayment = await withTransaction(async (connection) => {
            const [loans] = await connection.execute(
                'SELECT * FROM loans WHERE id = ? FOR UPDATE',
                [req.params.id]
            );

            if (!loans.length) {
                throw Object.assign(
                    new Error('Loan not found'),
                    { status: 404 }
                );
            }

            const [paidRows] = await connection.execute(
                `SELECT COALESCE(SUM(principal_paid), 0)
                    AS principal_paid
                 FROM loan_repayments
                 WHERE loan_id = ?`,
                [req.params.id]
            );

            const outstanding =
                Number(loans[0].principal_amount) -
                Number(paidRows[0].principal_paid);

            if (body.principal_paid > outstanding) {
                throw Object.assign(
                    new Error(
                        'Principal repayment exceeds outstanding balance'
                    ),
                    { status: 400 }
                );
            }

            const id = crypto.randomUUID();

            await connection.execute(
                `INSERT INTO loan_repayments (
                    id, loan_id, payment_date, principal_paid,
                    interest_paid, payment_method, transaction_reference,
                    proof_url, remarks, recorded_by
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    id,
                    req.params.id,
                    body.payment_date,
                    body.principal_paid,
                    body.interest_paid,
                    body.payment_method || null,
                    body.transaction_reference || null,
                    body.proof_url || null,
                    body.remarks || null,
                    req.user.id
                ]
            );

            const newBalance = outstanding - body.principal_paid;

            if (newBalance <= 0) {
                await connection.execute(
                    "UPDATE loans SET status = 'PAID' WHERE id = ?",
                    [req.params.id]
                );
            }

            const [rows] = await connection.execute(
                'SELECT * FROM loan_repayments WHERE id = ?',
                [id]
            );

            return {
                ...rows[0],
                outstanding_principal: newBalance
            };
        });

        res.status(201).json(repayment);
    } catch (error) {
        next(error);
    }
});

router.get('/loans/:id/repayments', management, async (req, res, next) => {
    try {
        const rows = await query(
            `SELECT * FROM loan_repayments
             WHERE loan_id = ?
             ORDER BY payment_date DESC, created_at DESC`,
            [req.params.id]
        );

        res.json(rows);
    } catch (error) {
        next(error);
    }
});

// --------------------------------------------------
// DASHBOARD AND FINANCIAL REPORTS
// --------------------------------------------------

router.get('/reports/summary', management, async (req, res, next) => {
    try {
        const from = req.query.from ||
            new Date().toISOString().slice(0, 10);

        const to = req.query.to || from;

        const rows = await query(
            `SELECT
                (SELECT COALESCE(SUM(expected_amount), 0)
                 FROM sales
                 WHERE sale_date BETWEEN ? AND ?) AS revenue,

                (SELECT COALESCE(SUM(amount), 0)
                 FROM deposits
                 WHERE payment_date BETWEEN ? AND ?) AS deposits,

                (SELECT COALESCE(SUM(amount), 0)
                 FROM expenses
                 WHERE expense_date BETWEEN ? AND ?) AS expenses,

                (SELECT COALESCE(SUM(wage_amount), 0)
                 FROM production_records
                 WHERE production_date BETWEEN ? AND ?) AS wages,

                (SELECT COALESCE(SUM(principal_paid), 0)
                 FROM loan_repayments
                 WHERE payment_date BETWEEN ? AND ?) AS loan_principal_repaid,

                (SELECT COALESCE(SUM(interest_paid), 0)
                 FROM loan_repayments
                 WHERE payment_date BETWEEN ? AND ?) AS loan_interest_paid`,
            [
                from, to,
                from, to,
                from, to,
                from, to,
                from, to,
                from, to
            ]
        );

        const summary = rows[0];

        summary.net_profit =
            Number(summary.revenue) -
            Number(summary.expenses) -
            Number(summary.wages) -
            Number(summary.loan_interest_paid);

        summary.available_after_loan_repayment =
            summary.net_profit -
            Number(summary.loan_principal_repaid);

        res.json({
            period: { from, to },
            ...summary
        });
    } catch (error) {
        next(error);
    }
});

// --------------------------------------------------
// PRODUCTION WAGE RATE SETTINGS
// --------------------------------------------------

// Production roles can view the current rate.
router.get('/production/wage-rate', production, async (req, res, next) => {
    try {
        const rows = await query(
            `SELECT setting_value
             FROM app_settings
             WHERE setting_key = ?`,
            ['production_wage_rate_per_100']
        );

        let rate = 0;

        if (rows.length) {
            let value = rows[0].setting_value;

            if (typeof value === 'string') {
                value = JSON.parse(value);
            }

            rate = Number(value.rate || 0);
        }

        res.json({ wage_rate_per_100: rate });
    } catch (error) {
        next(error);
    }
});

// Only Management can change the rate.
router.patch('/production/wage-rate', management, async (req, res, next) => {
    try {
        const body = z.object({
            wage_rate_per_100: z.number().finite().nonnegative()
        }).parse(req.body);

        await pool.execute(
            `INSERT INTO app_settings
                (setting_key, setting_value, updated_by)
             VALUES (?, JSON_OBJECT('rate', ?), ?)
             ON DUPLICATE KEY UPDATE
                setting_value = JSON_OBJECT('rate', ?),
                updated_by = ?,
                updated_at = CURRENT_TIMESTAMP`,
            [
                'production_wage_rate_per_100',
                body.wage_rate_per_100,
                req.user.id,
                body.wage_rate_per_100,
                req.user.id
            ]
        );

        res.json({
            message: 'Production wage rate updated successfully',
            wage_rate_per_100: body.wage_rate_per_100
        });
    } catch (error) {
        next(error);
    }
});

module.exports = router;