-- Esquema Kokorokito. Idempotente: se ejecuta en cada arranque.
-- Montos siempre en céntimos (INT). Fechas de jornada en texto YYYY-MM-DD (hora de Lima).

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('MOZO','HORNERO','CAJERO','GERENCIA','ADMIN')),
  password_hash TEXT NOT NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by INT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Perfiles GERENCIA (v2) y ADMIN (v3): las bases instaladas antes conservan la restricción vieja; se reescribe solo si falta.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'users_role_check' AND conrelid = 'users'::regclass
       AND pg_get_constraintdef(oid) LIKE '%ADMIN%'
  ) THEN
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('MOZO','HORNERO','CAJERO','GERENCIA','ADMIN'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS sessions (
  id SERIAL PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);

CREATE TABLE IF NOT EXISTS recovery_codes (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id),
  code_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS recovery_codes_user_idx ON recovery_codes(user_id);

CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS categories_name_uq ON categories (lower(name));

CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  category_id INT NOT NULL REFERENCES categories(id),
  name TEXT NOT NULL,
  price_cents INT CHECK (price_cents IS NULL OR price_cents > 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 100,
  created_by INT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS products_name_uq ON products (lower(name));

CREATE TABLE IF NOT EXISTS price_changes (
  id SERIAL PRIMARY KEY,
  product_id INT NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  old_price_cents INT,
  new_price_cents INT,
  context TEXT NOT NULL CHECK (context IN ('CREACION','APERTURA','JORNADA','FUERA_DE_JORNADA')),
  caja_session_id INT,
  user_id INT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS price_changes_product_idx ON price_changes(product_id);

CREATE TABLE IF NOT EXISTS payment_methods (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('EFECTIVO','YAPE','PLIN','TARJETA','OTRO')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS payment_methods_name_uq ON payment_methods (lower(name));

CREATE TABLE IF NOT EXISTS caja_sessions (
  id SERIAL PRIMARY KEY,
  jornada TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ABIERTA','CERRADA')),
  opened_by INT NOT NULL REFERENCES users(id),
  opened_at TIMESTAMPTZ NOT NULL,
  cash_initial_cents INT NOT NULL CHECK (cash_initial_cents >= 0),
  yape_initial_cents INT NOT NULL CHECK (yape_initial_cents >= 0),
  prices_snapshot JSONB NOT NULL,
  next_order_numero INT NOT NULL DEFAULT 1,
  next_llevar_numero INT NOT NULL DEFAULT 1,
  closed_by INT REFERENCES users(id),
  closed_at TIMESTAMPTZ,
  cash_counted_cents INT,
  yape_final_cents INT,
  close_notes TEXT,
  pending_incident JSONB,
  report JSONB,
  shared_at TIMESTAMPTZ,
  share_count INT NOT NULL DEFAULT 0
);
-- Una sola apertura por jornada y una sola caja abierta a la vez.
CREATE UNIQUE INDEX IF NOT EXISTS caja_jornada_uq ON caja_sessions (jornada);
CREATE UNIQUE INDEX IF NOT EXISTS caja_one_open_uq ON caja_sessions (status) WHERE status = 'ABIERTA';

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  caja_session_id INT NOT NULL REFERENCES caja_sessions(id),
  numero INT,
  origen TEXT NOT NULL DEFAULT 'NORMAL' CHECK (origen IN ('NORMAL','CONTINGENCIA')),
  tipo TEXT NOT NULL CHECK (tipo IN ('MESA','LLEVAR')),
  mesa INT CHECK (mesa IS NULL OR mesa BETWEEN 1 AND 99),
  llevar_numero INT,
  prep_status TEXT NOT NULL CHECK (prep_status IN ('BORRADOR','RECIBIDO','EN_PREPARACION','LISTO','ENTREGADO','ANULADO')),
  pay_status TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (pay_status IN ('PENDIENTE','PAGADO')),
  is_open BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT NOT NULL DEFAULT '',
  total_cents INT NOT NULL DEFAULT 0,
  version INT NOT NULL DEFAULT 1,
  has_updates BOOLEAN NOT NULL DEFAULT FALSE,
  kitchen_seen_at TIMESTAMPTZ,
  bill_requested_at TIMESTAMPTZ,
  created_by INT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL,
  confirmed_by INT REFERENCES users(id),
  confirmed_at TIMESTAMPTZ,
  prep_updated_at TIMESTAMPTZ,
  prep_updated_by INT REFERENCES users(id),
  delivered_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  annul_reason TEXT,
  contingency_ref TEXT,
  occurred_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Una mesa no puede tener dos pedidos abiertos al mismo tiempo.
CREATE UNIQUE INDEX IF NOT EXISTS orders_mesa_open_uq ON orders (mesa) WHERE is_open AND mesa IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS orders_numero_uq ON orders (caja_session_id, numero) WHERE numero IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS orders_llevar_uq ON orders (caja_session_id, llevar_numero) WHERE llevar_numero IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS orders_contingency_uq ON orders (caja_session_id, lower(contingency_ref)) WHERE contingency_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_open_idx ON orders (is_open);
CREATE INDEX IF NOT EXISTS orders_session_idx ON orders (caja_session_id);

CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL REFERENCES orders(id),
  product_id INT REFERENCES products(id),
  product_name TEXT NOT NULL,
  category_name TEXT NOT NULL DEFAULT '',
  unit_price_cents INT NOT NULL CHECK (unit_price_cents >= 0),
  quantity INT NOT NULL CHECK (quantity >= 0),
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ACTIVO' CHECK (status IN ('ACTIVO','CANCELADO')),
  is_additional BOOLEAN NOT NULL DEFAULT FALSE,
  added_by INT NOT NULL REFERENCES users(id),
  added_at TIMESTAMPTZ NOT NULL,
  sent_at TIMESTAMPTZ,
  sale_time TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items(order_id);

CREATE TABLE IF NOT EXISTS order_changes (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL REFERENCES orders(id),
  item_id INT REFERENCES order_items(id),
  product_name TEXT,
  change_type TEXT NOT NULL,
  qty_before INT,
  qty_after INT,
  detail TEXT,
  user_id INT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS order_changes_order_idx ON order_changes(order_id);

CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL REFERENCES orders(id),
  caja_session_id INT NOT NULL REFERENCES caja_sessions(id),
  total_cents INT NOT NULL CHECK (total_cents > 0),
  status TEXT NOT NULL DEFAULT 'VALIDO' CHECK (status IN ('VALIDO','ANULADO')),
  idempotency_key TEXT,
  created_by INT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL,
  annulled_by INT REFERENCES users(id),
  annulled_at TIMESTAMPTZ,
  annul_reason TEXT
);
-- Un pedido no puede tener dos cobros válidos.
CREATE UNIQUE INDEX IF NOT EXISTS payments_one_valid_uq ON payments (order_id) WHERE status = 'VALIDO';
CREATE UNIQUE INDEX IF NOT EXISTS payments_idem_uq ON payments (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS payments_session_idx ON payments (caja_session_id);

CREATE TABLE IF NOT EXISTS payment_lines (
  id SERIAL PRIMARY KEY,
  payment_id INT NOT NULL REFERENCES payments(id),
  method_id INT NOT NULL REFERENCES payment_methods(id),
  method_name TEXT NOT NULL,
  method_kind TEXT NOT NULL,
  amount_cents INT NOT NULL CHECK (amount_cents > 0),
  received_cents INT,
  change_cents INT
);
CREATE INDEX IF NOT EXISTS payment_lines_payment_idx ON payment_lines(payment_id);

CREATE TABLE IF NOT EXISTS cash_movements (
  id SERIAL PRIMARY KEY,
  caja_session_id INT NOT NULL REFERENCES caja_sessions(id),
  direction TEXT NOT NULL CHECK (direction IN ('INGRESO','SALIDA')),
  method_kind TEXT NOT NULL CHECK (method_kind IN ('EFECTIVO','YAPE','PLIN','TARJETA','OTRO')),
  amount_cents INT NOT NULL CHECK (amount_cents > 0),
  reason TEXT NOT NULL,
  created_by INT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS cash_movements_session_idx ON cash_movements(caja_session_id);

CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id),
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  details JSONB,
  ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_created_idx ON audit_log(created_at DESC);

-- Protección: no se eliminan físicamente pedidos, pagos ni cierres.
CREATE OR REPLACE FUNCTION kk_forbid_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'No se permite eliminar registros de %', TG_TABLE_NAME;
END $$;

DROP TRIGGER IF EXISTS orders_no_delete ON orders;
CREATE TRIGGER orders_no_delete BEFORE DELETE ON orders FOR EACH ROW EXECUTE FUNCTION kk_forbid_delete();
DROP TRIGGER IF EXISTS order_items_no_delete ON order_items;
CREATE TRIGGER order_items_no_delete BEFORE DELETE ON order_items FOR EACH ROW EXECUTE FUNCTION kk_forbid_delete();
DROP TRIGGER IF EXISTS payments_no_delete ON payments;
CREATE TRIGGER payments_no_delete BEFORE DELETE ON payments FOR EACH ROW EXECUTE FUNCTION kk_forbid_delete();
DROP TRIGGER IF EXISTS payment_lines_no_delete ON payment_lines;
CREATE TRIGGER payment_lines_no_delete BEFORE DELETE ON payment_lines FOR EACH ROW EXECUTE FUNCTION kk_forbid_delete();
DROP TRIGGER IF EXISTS caja_sessions_no_delete ON caja_sessions;
CREATE TRIGGER caja_sessions_no_delete BEFORE DELETE ON caja_sessions FOR EACH ROW EXECUTE FUNCTION kk_forbid_delete();
DROP TRIGGER IF EXISTS cash_movements_no_delete ON cash_movements;
CREATE TRIGGER cash_movements_no_delete BEFORE DELETE ON cash_movements FOR EACH ROW EXECUTE FUNCTION kk_forbid_delete();
DROP TRIGGER IF EXISTS audit_log_no_delete ON audit_log;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION kk_forbid_delete();

-- Un cierre de caja no se modifica (solo se registra cuántas veces se compartió).
CREATE OR REPLACE FUNCTION kk_protect_closed_caja() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'CERRADA' AND (
       NEW.status, NEW.report, NEW.cash_counted_cents, NEW.yape_final_cents, NEW.closed_at,
       NEW.cash_initial_cents, NEW.yape_initial_cents, NEW.prices_snapshot, NEW.close_notes
     ) IS DISTINCT FROM (
       OLD.status, OLD.report, OLD.cash_counted_cents, OLD.yape_final_cents, OLD.closed_at,
       OLD.cash_initial_cents, OLD.yape_initial_cents, OLD.prices_snapshot, OLD.close_notes
     ) THEN
    RAISE EXCEPTION 'Un cierre de caja no se puede modificar';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS caja_sessions_protect_closed ON caja_sessions;
CREATE TRIGGER caja_sessions_protect_closed BEFORE UPDATE ON caja_sessions FOR EACH ROW EXECUTE FUNCTION kk_protect_closed_caja();

-- Un pago no cambia de importe ni de pedido; solo puede anularse.
CREATE OR REPLACE FUNCTION kk_protect_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.order_id, NEW.total_cents, NEW.caja_session_id, NEW.created_at)
     IS DISTINCT FROM (OLD.order_id, OLD.total_cents, OLD.caja_session_id, OLD.created_at) THEN
    RAISE EXCEPTION 'Un pago registrado no se puede modificar';
  END IF;
  IF OLD.status = 'ANULADO' AND NEW.status <> 'ANULADO' THEN
    RAISE EXCEPTION 'Un pago anulado no se puede reactivar';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS payments_protect ON payments;
CREATE TRIGGER payments_protect BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION kk_protect_payment();
