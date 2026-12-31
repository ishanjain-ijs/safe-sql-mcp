CREATE TABLE customers (id serial PRIMARY KEY, name text, city text);
CREATE TABLE products (id serial PRIMARY KEY, name text, price numeric);
CREATE TABLE orders (
  id serial PRIMARY KEY,
  customer_id int REFERENCES customers(id),
  product_id int REFERENCES products(id),
  quantity int,
  created_at timestamptz DEFAULT now()
);

INSERT INTO customers (name, city) VALUES
  ('Asha Traders', 'Bhilwara'), ('Mehta Retail', 'Jaipur'), ('Sharma Stores', 'Delhi');
INSERT INTO products (name, price) VALUES
  ('Cotton Fabric (m)', 240), ('Denim (m)', 410), ('Linen (m)', 520);
INSERT INTO orders (customer_id, product_id, quantity) VALUES
  (1, 1, 120), (1, 3, 40), (2, 2, 75), (3, 1, 200);
