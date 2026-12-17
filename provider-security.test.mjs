import test from 'node:test';
import assert from 'node:assert/strict';
import {
 normalizeProviderKey,
 udaMatchesProvider,
 sanitizeUdaForProvider,
 parseSysConfigFromUdas,
 stripAndFilterStateData
} from '../api/[action].js';

test('provider matching is case/accent-insensitive and never matches unassigned or SYS records', () => {
 assert.equal(normalizeProviderKey('  Óliver   Meléndrez '), 'OLIVER MELENDREZ');
 assert.equal(udaMatchesProvider({ uda: 'U1', prov: 'Óliver Meléndrez' }, 'oliver melendrez'), true);
 assert.equal(udaMatchesProvider({ uda: 'U2', prov: 'ITS MAID / Oliver Melendrez' }, 'OLIVER MELENDREZ'), true);
 assert.equal(udaMatchesProvider({ uda: 'U2B', prov: 'EUKEN' }, 'euken'), true);
 assert.equal(udaMatchesProvider({ uda: 'U2C', prov: 'Euken Servicios' }, 'EUKEN'), true);
 assert.equal(udaMatchesProvider({ uda: 'U2D', prov: 'Ing. Eukén' }, 'euken'), true);
 assert.equal(udaMatchesProvider({ uda: 'U3', prov: 'CARLOS RAMOS' }, 'OLIVER MELENDREZ'), false);
 assert.equal(udaMatchesProvider({ uda: 'U4', prov: '' }, 'OLIVER MELENDREZ'), false);
 assert.equal(udaMatchesProvider({ uda: '__SYS_CONFIG__', prov: 'OLIVER MELENDREZ' }, 'OLIVER MELENDREZ'), false);
});

test('server state filtering strips __SYS_CONFIG__, hides other providers UDAs, and redacts all financial/sensitive fields', () => {
 const sysRow = {
  uda: '__SYS_CONFIG__',
  comentarios: JSON.stringify({
   providerUsers: { tec_oliver: 'Oliver Melendrez' },
   driveWebhookUrl: 'https://script.google.com/macros/s/abc/exec',
   driveWebhookSecret: 'sec123'
  })
 };
 const rawState = {
  udas: [
   sysRow,
   {
    uda: 'A2608-6610',
    sucursal: 'MANEADERO',
    cr: '6610',
    direccion: 'Carretera Transpeninsular Km 123, Ensenada, BC',
    desc: 'Reubicación de pantalla',
    estatus: 'En obra',
    prov: 'Óliver Meléndrez',
    costo: 18500,
    venta: 30500.43,
    montoAprobado: true,
    fFact: '2026-11-15',
    fPago: '2026-12-15',
    folio: 'F-999',
    comentarios: 'Nota confidencial de cobro BBVA',
    documentos: [{ id: 'd1', nombre: 'Carátula', tipo: 'Excel', url: 'https://drive.google.com/secret' }],
    visitas: [{ f: '2026-11-03', n: '[09:30] Recorrido' }]
   },
   {
    uda: 'A2608-9999',
    sucursal: 'OTRA SUCURSAL',
    cr: '9999',
    desc: 'Obra de otro proveedor',
    estatus: 'En obra',
    prov: 'OTRO PROVEEDOR',
    costo: 9000,
    venta: 22000
   }
  ],
  gastos: [
   { id: 1, uda: 'A2608-6610', monto: 4500, concepto: 'Pago anticipo' }
  ]
 };

 const { config } = parseSysConfigFromUdas(rawState.udas);
 assert.equal(config.providerUsers.tec_oliver, 'Oliver Melendrez');

 // 1. Provider view: only sees A2608-6610, zero financials/comments/docs/expenses, keeps address & visits
 const providerData = stripAndFilterStateData(rawState, { username: 'tec_oliver', role: 'member' }, config);
 assert.equal(providerData.udas.length, 1);
 assert.equal(providerData.udas[0].uda, 'A2608-6610');
 assert.equal(providerData.udas[0].direccion, 'Carretera Transpeninsular Km 123, Ensenada, BC');
 assert.equal(providerData.udas[0].costo, 0);
 assert.equal(providerData.udas[0].venta, 0);
 assert.equal(providerData.udas[0].montoAprobado, false);
 assert.equal(providerData.udas[0].fFact, '');
 assert.equal(providerData.udas[0].fPago, '');
 assert.equal(providerData.udas[0].folio, '');
 assert.equal(providerData.udas[0].comentarios, '');
 assert.deepEqual(providerData.udas[0].documentos, []);
 assert.equal(providerData.udas[0].visitas.length, 1);
 assert.deepEqual(providerData.gastos, []);

 // 2. Admin view: sees all real UDAs and expenses, but __SYS_CONFIG__ is stripped from udas list
 const adminData = stripAndFilterStateData(rawState, { username: 'cesar', role: 'admin' }, config);
 assert.equal(adminData.udas.length, 2);
 assert.equal(adminData.udas.some(u => u.uda === '__SYS_CONFIG__'), false);
 assert.equal(adminData.udas[0].venta, 30500.43);
 assert.equal(adminData.gastos.length, 1);
});
