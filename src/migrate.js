
const fs = require('fs');
const path = require('path');
const { pool } = require('./db');

async function migrate() {
    let connection;

    try {
        connection = await pool.getConnection();

        console.log('Connected to MySQL successfully.');

        const schemaPath = path.join(
            __dirname,
            '../db/schema.sql'
        );

        const schema = fs.readFileSync(schemaPath, 'utf8');

        const statements = schema
            .split(';')
            .map(statement => statement.trim())
            .filter(Boolean);

        for (const statement of statements) {
            await connection.query(statement);
        }

        console.log('Database migration completed successfully.');

    } catch (error) {
        console.error('Migration failed:', error.message);
        process.exitCode = 1;

    } finally {
        if (connection) connection.release();
        await pool.end();
    }
}

migrate();
