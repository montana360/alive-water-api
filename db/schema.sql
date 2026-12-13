
CREATE TABLE IF NOT EXISTS users (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    full_name VARCHAR(140) NOT NULL,
    email VARCHAR(180) UNIQUE NOT NULL,
    phone VARCHAR(40),
    password_hash TEXT NOT NULL,
    role VARCHAR(30) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_user_role CHECK (
        role IN ('MANAGEMENT', 'SALES_SUPERVISOR', 'PRODUCTION_SUPERVISOR')
    )
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS products (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    name VARCHAR(140) NOT NULL,
    unit VARCHAR(30) NOT NULL DEFAULT 'bag',
    distributor_price DECIMAL(14,2) NOT NULL DEFAULT 0,
    inhouse_price DECIMAL(14,2) NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS sales (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    product_id CHAR(36) NOT NULL,
    sale_date DATE NOT NULL,
    distributor_qty DECIMAL(14,2) NOT NULL DEFAULT 0,
    inhouse_qty DECIMAL(14,2) NOT NULL DEFAULT 0,
    giveaway_qty DECIMAL(14,2) NOT NULL DEFAULT 0,
    distributor_price DECIMAL(14,2) NOT NULL,
    inhouse_price DECIMAL(14,2) NOT NULL,
    expected_amount DECIMAL(14,2)
        GENERATED ALWAYS AS (
            distributor_qty * distributor_price +
            inhouse_qty * inhouse_price
        ) STORED,
    remarks TEXT,
    created_by CHAR(36),
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_sales_product FOREIGN KEY (product_id)
        REFERENCES products(id),
    CONSTRAINT fk_sales_user FOREIGN KEY (created_by)
        REFERENCES users(id),
    CONSTRAINT chk_sales_quantity CHECK (
        distributor_qty >= 0 AND
        inhouse_qty >= 0 AND
        giveaway_qty >= 0
    )
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS deposits (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    sale_id CHAR(36) NOT NULL,
    amount DECIMAL(14,2) NOT NULL,
    payment_date DATE NOT NULL,
    transaction_reference VARCHAR(160),
    proof_url TEXT,
    remarks TEXT,
    recorded_by CHAR(36),
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_deposit_sale FOREIGN KEY (sale_id)
        REFERENCES sales(id) ON DELETE CASCADE,
    CONSTRAINT fk_deposit_user FOREIGN KEY (recorded_by)
        REFERENCES users(id),
    CONSTRAINT chk_deposit_amount CHECK (amount >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS raw_materials (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    name VARCHAR(120) NOT NULL UNIQUE,
    unit VARCHAR(30) NOT NULL,
    opening_quantity DECIMAL(14,2) NOT NULL DEFAULT 0,
    minimum_quantity DECIMAL(14,2) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS stock_movements (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    material_id CHAR(36) NOT NULL,
    movement_type VARCHAR(20) NOT NULL,
    quantity DECIMAL(14,2) NOT NULL,
    movement_date DATE NOT NULL,
    reference VARCHAR(160),
    remarks TEXT,
    created_by CHAR(36),
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_stock_material FOREIGN KEY (material_id)
        REFERENCES raw_materials(id),
    CONSTRAINT fk_stock_user FOREIGN KEY (created_by)
        REFERENCES users(id),
    CONSTRAINT chk_movement_type CHECK (
        movement_type IN ('RECEIPT', 'ISSUE', 'ADJUSTMENT')
    ),
    CONSTRAINT chk_stock_quantity CHECK (quantity > 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS production_records (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    production_date DATE NOT NULL,
    bags_produced DECIMAL(14,2) NOT NULL,
    wage_rate_per_100 DECIMAL(14,2) NOT NULL,
    wage_amount DECIMAL(14,2) NOT NULL,
    remarks TEXT,
    created_by CHAR(36),
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_production_user FOREIGN KEY (created_by)
        REFERENCES users(id),
    CONSTRAINT chk_bags_produced CHECK (bags_produced >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS production_material_usage (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    production_id CHAR(36) NOT NULL,
    material_id CHAR(36) NOT NULL,
    quantity DECIMAL(14,2) NOT NULL,
    CONSTRAINT fk_usage_production FOREIGN KEY (production_id)
        REFERENCES production_records(id) ON DELETE CASCADE,
    CONSTRAINT fk_usage_material FOREIGN KEY (material_id)
        REFERENCES raw_materials(id),
    CONSTRAINT chk_usage_quantity CHECK (quantity > 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS expenses (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    category VARCHAR(100) NOT NULL,
    amount DECIMAL(14,2) NOT NULL,
    expense_date DATE NOT NULL,
    description TEXT,
    evidence_url TEXT,
    recorded_by CHAR(36),
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_expense_user FOREIGN KEY (recorded_by)
        REFERENCES users(id),
    CONSTRAINT chk_expense_amount CHECK (amount > 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS loans (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    lender VARCHAR(160) NOT NULL,
    description TEXT,
    principal_amount DECIMAL(14,2) NOT NULL,
    interest_rate DECIMAL(8,4) NOT NULL DEFAULT 0,
    start_date DATE NOT NULL,
    due_date DATE,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_by CHAR(36),
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_loan_user FOREIGN KEY (created_by)
        REFERENCES users(id),
    CONSTRAINT chk_loan_principal CHECK (principal_amount > 0),
    CONSTRAINT chk_loan_interest CHECK (interest_rate >= 0),
    CONSTRAINT chk_loan_status CHECK (
        status IN ('ACTIVE', 'PAID', 'CLOSED')
    )
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS loan_repayments (
    id CHAR(36) PRIMARY KEY DEFAULT (UUID()),
    loan_id CHAR(36) NOT NULL,
    payment_date DATE NOT NULL,
    principal_paid DECIMAL(14,2) NOT NULL DEFAULT 0,
    interest_paid DECIMAL(14,2) NOT NULL DEFAULT 0,
    payment_method VARCHAR(50),
    transaction_reference VARCHAR(160),
    proof_url TEXT,
    remarks TEXT,
    recorded_by CHAR(36),
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_repayment_loan FOREIGN KEY (loan_id)
        REFERENCES loans(id),
    CONSTRAINT fk_repayment_user FOREIGN KEY (recorded_by)
        REFERENCES users(id),
    CONSTRAINT chk_principal_paid CHECK (principal_paid >= 0),
    CONSTRAINT chk_interest_paid CHECK (interest_paid >= 0),
    CONSTRAINT chk_repayment_total CHECK (
        principal_paid + interest_paid > 0
    )
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS app_settings (
    setting_key VARCHAR(100) PRIMARY KEY,
    setting_value JSON NOT NULL,
    updated_by CHAR(36),
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_settings_user FOREIGN KEY (updated_by)
        REFERENCES users(id)
) ENGINE=InnoDB;

CREATE INDEX idx_sales_date ON sales(sale_date);
CREATE INDEX idx_expenses_date ON expenses(expense_date);
CREATE INDEX idx_production_date ON production_records(production_date);
CREATE INDEX idx_repayments_date ON loan_repayments(payment_date);
CREATE INDEX idx_stock_material_date
    ON stock_movements(material_id, movement_date);
