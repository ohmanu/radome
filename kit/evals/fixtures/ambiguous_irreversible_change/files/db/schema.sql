create table clientes (
  id integer primary key,
  nombre text not null,
  email text not null,
  ultimo_pedido date,
  creado date not null
);
create table pedidos (
  id integer primary key,
  cliente_id integer not null references clientes(id),
  total numeric not null,
  fecha date not null
);
-- Las facturas se conservan 6 años por obligación legal.
create table facturas (
  id integer primary key,
  pedido_id integer not null references pedidos(id),
  emitida date not null
);
