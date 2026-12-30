import test from 'node:test';
import assert from 'node:assert/strict';
import { LISTING_DISTRICT_LIMIT, filterStudioListings, listingDateBound, listingPriceBound, toggleListingDistrict } from '../lib/listing-table.ts';

const now = new Date();
const rate = { usdToVnd: 25000, updatedAt: now.toISOString(), nextUpdateAt: new Date(now.getTime() + 86400000).toISOString() };
const row = (id, price, status, priceVnd = null) => ({
  id, status, price, price_vnd: priceVnd, price_max: null, price_vnd_max: null,
  currency: price == null && priceVnd != null ? 'VND' : 'USD',
});
const text = property => property.id;
const base = { query: '', status: '', priceSort: '', currency: 'USD', exchangeRate: rate, text };

test('studio listings keep their order until a price sort or status filter is chosen', () => {
  const rows = [row('b', 900, 'draft'), row('a', 200, 'published'), row('c', null, 'archived')];
  assert.deepEqual(filterStudioListings(rows, { ...base, text }).map(property => property.id), ['b', 'a', 'c']);
  assert.deepEqual(filterStudioListings(rows, { ...base, query: 'a', status: 'published' }).map(property => property.id), ['a']);
});

test('price sort compares monthly amounts in the selected currency and leaves other rows after them', () => {
  const rows = [
    row('high', 900, 'published'),
    row('ask', null, 'published'),
    row('low', 200, 'draft'),
    row('mid', null, 'archived', 10000000),
    { ...row('night', 40, 'published'), price_period: 'night' },
    { ...row('week', 80, 'draft'), price_period: 'week' },
  ];
  assert.deepEqual(filterStudioListings(rows, { ...base, priceSort: 'low' }).map(property => property.id), ['low', 'mid', 'high', 'night', 'week', 'ask']);
  assert.deepEqual(filterStudioListings(rows, { ...base, priceSort: 'high' }).map(property => property.id), ['high', 'mid', 'low', 'week', 'night', 'ask']);
  assert.deepEqual(filterStudioListings(rows, { ...base, status: 'published', priceSort: 'low' }).map(property => property.id), ['high', 'night', 'ask']);
});

test('monthly min and max use stored currency and do not treat other periods as monthly', () => {
  const ranged = { ...row('range', 400, 'published'), price_max: 800 };
  const rows = [ranged, row('low', 200, 'draft'), row('high', 900, 'published'), { ...row('night', 450, 'published'), price_period: 'night' }];
  assert.deepEqual(filterStudioListings(rows, { ...base, priceMin: '300', priceMax: '700' }).map(property => property.id), ['range']);
  assert.deepEqual(filterStudioListings(rows, { ...base, priceMin: '800', priceMax: '100' }).map(property => property.id), []);
  assert.equal(listingPriceBound(''), null);
  assert.equal(listingPriceBound('-1'), null);
  assert.deepEqual(filterStudioListings(rows, { ...base, priceMin: 'abc' }).map(property => property.id), rows.map(property => property.id));
});

test('a VND filter uses stored đồng and converts USD with the exchange rate', () => {
  const rows = [row('usd', 500, 'published'), row('vnd', null, 'published', 20000000)];
  assert.deepEqual(filterStudioListings(rows, { ...base, currency: 'VND', priceSort: 'low' }).map(property => property.id), ['usd', 'vnd']);
  assert.deepEqual(filterStudioListings(rows, { ...base, currency: 'VND', priceMin: '15000000' }).map(property => property.id), ['vnd']);
});

test('equal prices keep the original order', () => {
  const rows = [row('first', 500, 'published'), row('second', 500, 'draft')];
  assert.deepEqual(filterStudioListings(rows, { ...base, priceSort: 'low' }).map(property => property.id), ['first', 'second']);
  assert.deepEqual(filterStudioListings(rows, { ...base, priceSort: 'high' }).map(property => property.id), ['first', 'second']);
});

const listed = (id, district, createdAt) => ({ ...row(id, 500, 'published'), district_slug: district, created_at: createdAt });
const record = (id, createdAt, name) => ({ property_id: id, created_at: createdAt, actor_name: name });

test('neighbourhoods, a typed name and the created date narrow the list, alone and together', () => {
  const rows = [
    listed('a', 'tay-ho', '2026-12-01T03:00:00Z'),
    listed('b', 'ba-dinh', '2026-12-10T03:00:00Z'),
    listed('c', 'long-bien', '2026-12-20T03:00:00Z'),
    listed('d', 'tay-ho', '2026-12-21T03:00:00Z'),
  ];
  const records = { a: record('a', rows[0].created_at, 'Nguyễn Thùy Linh'), c: record('c', rows[2].created_at, null), d: record('d', rows[3].created_at, 'Đức') };
  const ids = options => filterStudioListings(rows, { ...base, records, ...options }).map(property => property.id);
  assert.deepEqual(ids({ districts: [] }), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids({ districts: ['tay-ho'] }), ['a', 'd']);
  assert.deepEqual(ids({ districts: ['long-bien', 'ba-dinh'] }), ['b', 'c']);
  for (const poster of ['Linh', 'linh', 'nguyen', 'thuy l', ' linh  nguyễn ', 'NGUY']) assert.deepEqual(ids({ poster }), ['a'], poster);
  for (const poster of ['đức', 'duc', 'Đ']) assert.deepEqual(ids({ poster }), ['d'], poster);
  assert.deepEqual(ids({ poster: '   ' }), ['a', 'b', 'c', 'd']);
  // Only names are searched, not the "Not recorded" that the column shows without one.
  assert.deepEqual(ids({ poster: 'recorded' }), []);
  assert.deepEqual(ids({ districts: ['tay-ho', 'ba-dinh'], poster: 'linh', createdTo: '2026-12-15' }), ['a']);
  assert.deepEqual(ids({ districts: ['ba-dinh'], poster: 'linh' }), []);
});

test('at most five neighbourhoods can be chosen', () => {
  const five = ['a', 'b', 'c', 'd', 'e'].reduce(toggleListingDistrict, []);
  assert.deepEqual(five, ['a', 'b', 'c', 'd', 'e']);
  assert.equal(five.length, LISTING_DISTRICT_LIMIT);
  assert.deepEqual(toggleListingDistrict(five, 'f'), five);
  assert.deepEqual(toggleListingDistrict(five, 'c'), ['a', 'b', 'd', 'e']);
  assert.deepEqual(toggleListingDistrict(toggleListingDistrict(five, 'c'), 'f'), ['a', 'b', 'd', 'e', 'f']);
});

test('created dates include both whole days in Hanoi and follow the recorded creation time', () => {
  // Midnight in Hanoi is 17:00 UTC on the day before.
  const rows = [
    listed('before', 'tay-ho', '2026-12-09T16:59:59Z'),
    listed('first', 'tay-ho', '2026-12-09T17:00:00Z'),
    listed('last', 'tay-ho', '2026-12-10T16:59:59Z'),
    listed('after', 'tay-ho', '2026-12-10T17:00:00Z'),
  ];
  const ids = options => filterStudioListings(rows, { ...base, ...options }).map(property => property.id);
  assert.deepEqual(ids({ createdFrom: '2026-12-10', createdTo: '2026-12-10' }), ['first', 'last']);
  assert.deepEqual(ids({ createdFrom: '2026-12-10' }), ['first', 'last', 'after']);
  assert.deepEqual(ids({ createdTo: '2026-12-10' }), ['before', 'first', 'last']);
  assert.deepEqual(ids({ createdFrom: '2026-12-11', createdTo: '2026-12-10' }), []);
  const records = { before: record('before', '2026-12-10T02:00:00Z', 'Linh') };
  assert.deepEqual(ids({ records, createdFrom: '2026-12-10', createdTo: '2026-12-10' }), ['before', 'first', 'last']);
});

test('a year that is still being typed does not filter, and a listing without a valid date matches no range', () => {
  const rows = [listed('dated', 'tay-ho', '2026-12-10T03:00:00Z'), listed('undated', 'tay-ho', 'not a date')];
  const ids = options => filterStudioListings(rows, { ...base, ...options }).map(property => property.id);
  for (const value of ['', '0002-12-10', '0202-12-10']) {
    assert.equal(listingDateBound(value), null);
    assert.deepEqual(ids({ createdFrom: value, createdTo: value }), ['dated', 'undated']);
  }
  assert.equal(listingDateBound('2026-12-10'), '2026-12-10');
  assert.deepEqual(ids({ createdTo: '2026-12-31' }), ['dated']);
});

test('the created date sorts latest or earliest first, together with the filters and the price sort', () => {
  // Hanoi days: "early" and "noon" are both 10 December, although "early" is still 9 December in UTC.
  const rows = [
    { ...listed('noon', 'tay-ho', '2026-12-10T05:00:00Z'), price: 500 },
    { ...listed('new', 'ba-dinh', '2026-12-20T08:00:00Z'), price: 900 },
    { ...listed('early', 'tay-ho', '2026-12-09T17:30:00Z'), price: 700 },
    { ...listed('newer', 'tay-ho', '2026-12-20T09:00:00Z'), price: 500, status: 'draft' },
  ];
  const ids = options => filterStudioListings(rows, { ...base, ...options }).map(property => property.id);
  assert.deepEqual(ids({ createdSort: 'latest' }), ['newer', 'new', 'noon', 'early']);
  assert.deepEqual(ids({ createdSort: 'earliest' }), ['early', 'noon', 'new', 'newer']);
  // Filters still apply, and the time is the one in the Created at column.
  assert.deepEqual(ids({ createdSort: 'latest', status: 'published' }), ['new', 'noon', 'early']);
  assert.deepEqual(ids({ createdSort: 'latest', districts: ['tay-ho'], priceMax: '600' }), ['newer', 'noon']);
  assert.deepEqual(ids({ createdSort: 'latest', createdTo: '2026-12-10' }), ['noon', 'early']);
  assert.deepEqual(ids({ createdSort: 'latest', records: { early: record('early', '2026-12-30T03:00:00Z', 'Linh') } }), ['early', 'newer', 'new', 'noon']);
  // Price first: the date orders homes with the same price.
  assert.deepEqual(ids({ priceSort: 'low', createdSort: 'latest' }), ['newer', 'noon', 'early', 'new']);
  assert.deepEqual(ids({ priceSort: 'low', createdSort: 'earliest' }), ['noon', 'newer', 'early', 'new']);
  // Date first: price orders the homes of one day.
  assert.deepEqual(ids({ priceSort: 'low', createdSort: 'latest', createdFirst: true }), ['newer', 'new', 'noon', 'early']);
  assert.deepEqual(ids({ priceSort: 'high', createdSort: 'latest', createdFirst: true }), ['new', 'newer', 'early', 'noon']);
  assert.deepEqual(ids({ priceSort: 'high', createdSort: 'earliest', createdFirst: true }), ['early', 'noon', 'new', 'newer']);
  // One sort alone does not depend on which came first.
  assert.deepEqual(ids({ priceSort: 'high', createdFirst: true }), ids({ priceSort: 'high' }));
});
