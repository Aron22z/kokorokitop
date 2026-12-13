// Bebidas de la carta: cada una en vaso, 1 litro y 1 litro y medio (pedido del cliente).
export const DRINKS = ['Chicha de morada', 'Limonada frozen', 'Limonada de hierba luisa', 'Maracuyá', 'Aguaymanto'];
export const DRINK_SIZES = ['Vaso', '1 L', '1.5 L'];

/** Datos iniciales: carta del documento + pedido del cliente (1/2 pollo, pollo entero y tamaños de bebida) y medios de pago. */
export async function seed(db) {
  const cats = await db.query('SELECT count(*)::int AS n FROM categories');
  if (cats.rows[0].n === 0) {
    await db.tx(async (q) => {
      const pollos = (await q.query(
        "INSERT INTO categories (name, sort_order) VALUES ('Pollos a la brasa', 10) RETURNING id",
      )).rows[0].id;
      const bebidas = (await q.query(
        "INSERT INTO categories (name, sort_order) VALUES ('Bebidas', 20) RETURNING id",
      )).rows[0].id;
      const products = [
        [pollos, '1/4 de pollo a la brasa', 1250, 10],
        [pollos, '1/2 pollo a la brasa', null, 20],
        [pollos, 'Pollo entero a la brasa', null, 30],
        ...DRINKS.flatMap((drink, i) => DRINK_SIZES.map((size, j) => (
          [bebidas, `${drink} · ${size}`, null, (i * DRINK_SIZES.length + j + 1) * 10]
        ))),
      ];
      for (const [categoryId, name, price, order] of products) {
        await q.query(
          'INSERT INTO products (category_id, name, price_cents, sort_order) VALUES ($1, $2, $3, $4)',
          [categoryId, name, price, order],
        );
      }
    });
  }

  const pm = await db.query('SELECT count(*)::int AS n FROM payment_methods');
  if (pm.rows[0].n === 0) {
    for (const [name, kind, order] of [
      ['Efectivo', 'EFECTIVO', 10],
      ['Yape', 'YAPE', 20],
      ['Plin', 'PLIN', 30],
      ['Tarjeta', 'TARJETA', 40],
    ]) {
      await db.query('INSERT INTO payment_methods (name, kind, sort_order) VALUES ($1, $2, $3)', [name, kind, order]);
    }
  }
}
