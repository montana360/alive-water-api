
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const { authenticate } = require('./middleware/auth');
const { notFound, errorHandler } = require('./middleware/errors');

const app = express();
const db = require('./db');

app.use(helmet());
app.use(cors({
    origin: process.env.CORS_ORIGIN?.split(',') || true
}));
app.use(express.json({ limit: '2mb' }));
app.use(morgan('dev'));

app.use('/api', rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: true,
    legacyHeaders: false
}));

app.get('/health', (req, res) => {
    res.status(200).json({
        success: true,
        message: 'Alive Water API is running',
        timestamp: new Date().toISOString()
    });
});

app.get('/health/db', async (req, res) => {
    try {
        const [rows] = await db.query('SELECT 1 AS database_connected');

        res.status(200).json({
            success: true,
            message: 'Render is connected to TiDB successfully',
            database: 'alive_water',
            result: rows[0]
        });

    } catch (error) {
        console.error('Database connection failed:', error.message);

        res.status(500).json({
            success: false,
            message: 'Database connection failed',
            error: error.message
        });
    }
});

app.use('/api/v1/auth', require('./routes/auth'));
app.use('/api/v1', authenticate, require('./routes/business'));

app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 4000;

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Alive Water API running on port ${PORT}`);
});
