
const jwt = require('jsonwebtoken');
const { pool } = require('../db');

async function authenticate(req, res, next) {
    try {
        const header = req.headers.authorization || '';
        const token = header.startsWith('Bearer ')
            ? header.slice(7)
            : null;

        if (!token) {
            return res.status(401).json({
                message: 'Authentication required'
            });
        }

        const payload = jwt.verify(token, process.env.JWT_SECRET);

        const [rows] = await pool.execute(
            `SELECT id, full_name, email, role, is_active
             FROM users
             WHERE id = ?`,
            [payload.sub]
        );

        if (!rows.length || !rows[0].is_active) {
            return res.status(401).json({
                message: 'Account unavailable'
            });
        }

        req.user = rows[0];
        next();

    } catch (error) {
        return res.status(401).json({
            message: 'Invalid or expired token'
        });
    }
}

function allow(...roles) {
    return (req, res, next) => {
        if (roles.includes(req.user?.role)) {
            return next();
        }

        return res.status(403).json({
            message: 'You do not have permission to perform this action'
        });
    };
}

module.exports = { authenticate, allow };
