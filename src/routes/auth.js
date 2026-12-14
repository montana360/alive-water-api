
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');

const { pool } = require('../db');
const { authenticate } = require('../middleware/auth');

// Login
router.post('/login', async (req, res, next) => {
    try {
        const body = z.object({
            email: z.string().email(),
            password: z.string().min(1)
        }).parse(req.body);

        const [rows] = await pool.execute(
            `SELECT * FROM users
             WHERE LOWER(email) = LOWER(?)
             LIMIT 1`,
            [body.email]
        );

        if (
            !rows.length ||
            !rows[0].is_active ||
            !(await bcrypt.compare(
                body.password,
                rows[0].password_hash
            ))
        ) {
            return res.status(401).json({
                message: 'Invalid email or password'
            });
        }

        const user = rows[0];

        const token = jwt.sign(
            {
                sub: user.id,
                role: user.role
            },
            process.env.JWT_SECRET,
            {
                expiresIn: process.env.JWT_EXPIRES_IN || '1h'
            }
        );

        res.json({
            token,
            tokenType: 'Bearer',
            user: {
                id: user.id,
                name: user.full_name,
                email: user.email,
                role: user.role
            }
        });

    } catch (error) {
        next(error);
    }
});

// Get currently authenticated user
router.get('/me', authenticate, (req, res) => {
    res.json({
        user: {
            id: req.user.id,
            name: req.user.full_name,
            email: req.user.email,
            role: req.user.role
        }
    });
});

module.exports = router;
