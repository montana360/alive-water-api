
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { z } = require('zod');

const { pool } = require('../db');
const { authenticate, allow } = require('../middleware/auth');

const ROLES = [
    'MANAGEMENT',
    'SALES_SUPERVISOR',
    'PRODUCTION_SUPERVISOR'
];

const managementOnly = [authenticate, allow('MANAGEMENT')];

// Remove sensitive fields before returning user records.
const safeUserFields = `
    id,
    full_name,
    email,
    phone,
    role,
    is_active,
    created_at
`;

// GET /users - List all users
router.get('/', managementOnly, async (req, res, next) => {
    try {
        const [rows] = await pool.execute(
            `SELECT ${safeUserFields}
             FROM users
             ORDER BY created_at DESC`
        );

        res.json({ users: rows });
    } catch (error) {
        next(error);
    }
});

// POST /users - Create a user
router.post('/', managementOnly, async (req, res, next) => {
    try {
        const body = z.object({
            full_name: z.string().trim().min(2).max(140),
            email: z.string().trim().email().max(180),
            phone: z.string().trim().max(40).nullable().optional(),
            password: z.string().min(8).max(100),
            role: z.enum(ROLES)
        }).parse(req.body);

        const passwordHash = await bcrypt.hash(body.password, 12);

        await pool.execute(
            `INSERT INTO users
                (full_name, email, phone, password_hash, role)
             VALUES (?, ?, ?, ?, ?)`,
            [
                body.full_name,
                body.email,
                body.phone || null,
                passwordHash,
                body.role
            ]
        );

        const [rows] = await pool.execute(
            `SELECT ${safeUserFields}
             FROM users
             WHERE LOWER(email) = LOWER(?)
             LIMIT 1`,
            [body.email]
        );

        res.status(201).json({
            message: 'User created successfully',
            user: rows[0]
        });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({
                message: 'A user with this email already exists'
            });
        }
        next(error);
    }
});

// PATCH /users/:id - Update user details and role
router.patch('/:id', managementOnly, async (req, res, next) => {
    try {
        const body = z.object({
            full_name: z.string().trim().min(2).max(140).optional(),
            email: z.string().trim().email().max(180).optional(),
            phone: z.string().trim().max(40).nullable().optional(),
            role: z.enum(ROLES).optional()
        }).strict().parse(req.body);

        if (Object.keys(body).length === 0) {
            return res.status(400).json({
                message: 'Provide at least one field to update'
            });
        }

        // A manager cannot change their own role.
        if (
            req.params.id === req.user.id &&
            body.role !== undefined
        ) {
            return res.status(403).json({
                message: 'You cannot change your own role'
            });
        }

        const fields = [];
        const values = [];

        for (const [key, value] of Object.entries(body)) {
            fields.push(`${key} = ?`);
            values.push(value);
        }

        values.push(req.params.id);

        const [result] = await pool.execute(
            `UPDATE users
             SET ${fields.join(', ')}
             WHERE id = ?`,
            values
        );

        if (result.affectedRows === 0) {
            const [existing] = await pool.execute(
                'SELECT id FROM users WHERE id = ? LIMIT 1',
                [req.params.id]
            );

            if (!existing.length) {
                return res.status(404).json({
                    message: 'User not found'
                });
            }
        }

        const [rows] = await pool.execute(
            `SELECT ${safeUserFields}
             FROM users
             WHERE id = ?
             LIMIT 1`,
            [req.params.id]
        );

        res.json({
            message: 'User updated successfully',
            user: rows[0]
        });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({
                message: 'A user with this email already exists'
            });
        }
        next(error);
    }
});

// PATCH /users/:id/status - Activate or deactivate a user
router.patch('/:id/status', managementOnly, async (req, res, next) => {
    try {
        const body = z.object({
            is_active: z.boolean()
        }).parse(req.body);

        if (
            req.params.id === req.user.id &&
            body.is_active === false
        ) {
            return res.status(403).json({
                message: 'You cannot deactivate your own account'
            });
        }

        const [result] = await pool.execute(
            `UPDATE users
             SET is_active = ?
             WHERE id = ?`,
            [body.is_active ? 1 : 0, req.params.id]
        );

        if (result.affectedRows === 0) {
            const [existing] = await pool.execute(
                'SELECT id FROM users WHERE id = ? LIMIT 1',
                [req.params.id]
            );

            if (!existing.length) {
                return res.status(404).json({
                    message: 'User not found'
                });
            }
        }

        res.json({
            message: body.is_active
                ? 'User account activated'
                : 'User account deactivated'
        });
    } catch (error) {
        next(error);
    }
});

// PATCH /users/:id/password - Reset a user's password
router.patch('/:id/password', managementOnly, async (req, res, next) => {
    try {
        const body = z.object({
            password: z.string().min(8).max(100)
        }).parse(req.body);

        const passwordHash = await bcrypt.hash(body.password, 12);

        const [result] = await pool.execute(
            `UPDATE users
             SET password_hash = ?
             WHERE id = ?`,
            [passwordHash, req.params.id]
        );

        if (result.affectedRows === 0) {
            const [existing] = await pool.execute(
                'SELECT id FROM users WHERE id = ? LIMIT 1',
                [req.params.id]
            );

            if (!existing.length) {
                return res.status(404).json({
                    message: 'User not found'
                });
            }
        }

        res.json({
            message: 'Password reset successfully'
        });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
