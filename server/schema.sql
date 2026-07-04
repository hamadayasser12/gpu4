CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'Customer'
    CHECK (role IN ('Customer', 'Super Admin', 'Admin', 'Employee', 'Warehouse')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (LOWER(email));

CREATE TABLE IF NOT EXISTS app_collections (
  name TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS activity_log (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_set_updated_at ON users;
CREATE TRIGGER users_set_updated_at
BEFORE UPDATE ON users
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

INSERT INTO app_collections (name, payload)
VALUES
  ('products', '[]'::jsonb),
  ('categories', '[]'::jsonb),
  ('brands', '[]'::jsonb),
  ('coupons', '{}'::jsonb),
  ('offers', '{"flashSaleId": null, "weeklyDiscountIds": [], "featuredIds": []}'::jsonb),
  ('orders', '[]'::jsonb),
  ('messages', '[]'::jsonb),
  ('reviews', '[]'::jsonb),
  ('notifications', '[]'::jsonb),
  ('settings', '{"storeName": "", "email": "", "phone": "", "address": "", "currency": "EGP", "language": "ar", "theme": "light", "taxRate": 0, "shippingFee": 0, "maintenanceMode": false}'::jsonb)
ON CONFLICT (name) DO NOTHING;
