import test from 'node:test';
import assert from 'node:assert/strict';
import { hostHeaders, visitorAddressOn, visitorOn } from './helpers/public-intake-harness.mjs';

const from = headers => new Request('https://gary.example/api/enquiries', { headers });
const onNetlify = address => visitorAddressOn('netlify').visitorAddress(from({ [hostHeaders.netlify]: address }));

test('each host uses only the address header that it fills in itself', () => {
  for (const [host, header] of Object.entries(hostHeaders)) {
    const { visitorAddress } = visitorAddressOn(host);
    assert.equal(visitorAddress(from(visitorOn(host, '192.0.2.1', '198.51.100.1'))), '192.0.2.1');
    // A made-up address that arrives before the one the host adds changes nothing.
    assert.equal(visitorAddress(from({ [header]: '198.51.100.1, 192.0.2.1' })), '192.0.2.1');
    // Without the host's header, made-up ones are still ignored.
    for (const other of Object.values(hostHeaders)) if (other !== header) assert.equal(visitorAddress(from({ [other]: '198.51.100.1' })), 'local');
    assert.equal(visitorAddress(from({ [header]: ' ' })), 'local');
  }
});

test('different visitors are never counted together, and one IPv6 connection counts once', () => {
  const visitors = ['192.0.2.1', '192.0.2.10', '203.0.113.9', '2001:db8:1:2::1', '2001:db8:1:3::1', '2001:db8::1', '2001:db8:0:1::1', '2406:da18:b3d:e201::259'];
  assert.equal(new Set(visitors.map(onNetlify)).size, visitors.length);
  for (const same of ['2001:db8:1:2::1', '2001:0DB8:0001:0002:ffff:ffff:ffff:ffff', '2001:db8:1:2:3:4:5:6', '2001:db8:1:2::']) assert.equal(onNetlify(same), '2001:db8:1:2::/64');
  assert.equal(onNetlify('2001:db8::1'), '2001:db8:0:0::/64');
  // An IPv4 address written the IPv6 way is still that one address, not a block that everyone shares.
  assert.equal(onNetlify('::ffff:192.0.2.1'), '192.0.2.1');
  assert.notEqual(onNetlify('::ffff:192.0.2.1'), onNetlify('::ffff:192.0.2.2'));
});
