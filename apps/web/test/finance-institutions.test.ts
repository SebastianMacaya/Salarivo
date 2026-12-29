import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  findInstitution, institutions, luminance, matchInstitution, networks, searchInstitutions,
} from '../app/finance-institutions.ts';

test('las entidades tienen ids y alias inequívocos, productos y texto legible', () => {
  assert.equal(new Set(institutions.map(i => i.id)).size, institutions.length);
  for (const item of institutions) {
    assert.match(item.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    for (const name of [item.id, item.name, ...item.aliases]) assert.equal(findInstitution(name), item, name);
    assert.ok(item.short && item.products.length > 0);
    assert.match(item.color, /^#[0-9a-f]{6}$/i);
    assert.match(item.secondary, /^#[0-9a-f]{6}$/i);
    const a = luminance(item.color), b = luminance(item.textColor);
    assert.ok((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5, item.name);
  }
  assert.equal(findInstitution('efectivo')?.kind, 'cash');
  assert.equal(findInstitution('Cocos')?.products.includes('Billetera virtual'), true);
  assert.equal(findInstitution('Cocos')?.products.includes('Inversión'), true);
  assert.equal(findInstitution('other')?.generic, true);
  assert.deepEqual(networks.map(n => n.id), ['visa', 'mastercard', 'amex', 'cabal', 'maestro', 'other']);
});

test('el buscador admite partes de un nombre, abreviaturas, tildes y marcas anteriores', () => {
  for (const [query, id] of [
    [' MP ', 'mercado-pago'], ['MercaDOpa', 'mercado-pago'], ['B.N.A.', 'nacion'],
    ['bpn', 'bpn'], ['NEUQUÉN', 'bpn'], ['banco de cordoba', 'bancor'], ['uala', 'uala'],
    ['Santander Rio', 'santander'], ['Buenbit', 'nexo'], ['invertir online', 'iol'],
  ]) assert.equal(searchInstitutions(query)[0]?.id, id, query);
  assert.deepEqual(searchInstitutions('  '), institutions.filter(item => item.active));
  assert.equal(findInstitution('merca'), undefined);
  assert.equal(findInstitution(undefined), undefined);
  assert.equal(findInstitution(''), undefined);
  assert.equal(findInstitution('Visa'), undefined);
});

test('los encabezados se reconocen por palabras completas y descartan entidades ambiguas', () => {
  assert.equal(matchInstitution('VISA · Banco Santander Río')?.id, 'santander');
  assert.equal(matchInstitution('Banco Provincia del Neuquén Visa')?.id, 'bpn');
  assert.equal(matchInstitution('Visa Banco Provincia')?.id, 'provincia');
  assert.equal(matchInstitution('Banco de Galicia Visa')?.id, 'galicia');
  assert.equal(matchInstitution('MODO DE PAGO: Visa'), undefined);
  assert.equal(matchInstitution('Compra MP - Santander'), undefined);
  assert.equal(matchInstitution('Visa Santander / Galicia'), undefined);
  assert.equal(matchInstitution('Visa de la ciudad'), undefined);
  assert.equal(matchInstitution('Santanderino'), undefined);
  assert.equal(matchInstitution('Cuenta de ahorros familiar'), undefined);
});

test('los logos son archivos locales y los SVG no ejecutan código ni cargan recursos', () => {
  for (const id of ['santander', 'mercado-pago', 'belo']) assert.ok(findInstitution(id)?.logo, id);
  for (const item of [...institutions, ...networks]) {
    if (!item.logo) continue;
    assert.match(item.logo, /^\/finance\/[a-z0-9-]+\.(svg|webp|png)$/);
    const contents = readFileSync(new URL('../public' + item.logo, import.meta.url));
    assert.ok(contents.length > 0 && contents.length < 64 * 1024, item.name);
    if (item.logo.endsWith('.svg')) {
      const svg = contents.toString('utf8');
      assert.match(svg, /<svg\b[^>]*\bviewBox="/);
      assert.doesNotMatch(svg, /<script|<foreignObject|<image|<!DOCTYPE|<!ENTITY|\son\w+\s*=|href\s*=|url\s*\(|@import|javascript:/i);
    }
  }
});
