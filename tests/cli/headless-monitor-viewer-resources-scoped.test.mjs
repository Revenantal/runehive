import test from 'node:test';
import assert from 'node:assert/strict';
import { createViewerResources } from '../../tools/headless-monitor/viewer-resources.mjs';

const mirror = {
  status: () => 'unavailable',
  range: () => null,
  snapshot: () => null,
  subscribe: () => () => {},
};

test('scoped renderer accepts only its own replay and viewer routes', () => {
  const prefix = '/runs/test/00000000-0000-4000-8000-000000000001';
  const other = '/runs/test/00000000-0000-4000-8000-000000000002';
  const resources = createViewerResources({ mirror, gameHost: '127.0.0.1', routePrefix: prefix });
  assert.equal(resources.accepts(`${prefix}/viewer`), true);
  assert.equal(resources.accepts(`${prefix}/packets?at=3`), true);
  assert.equal(resources.accepts(`${prefix}/replay-info`), true);
  assert.equal(resources.accepts(`${other}/packets`), false);
  assert.equal(resources.accepts('/packets'), false);
  assert.equal(resources.accepts('/viewer'), false);
  assert.equal(resources.accepts('/client/client.js'), true);
  assert.throws(
    () => createViewerResources({ mirror, gameHost: '127.0.0.1', routePrefix: '/bad' }),
    { message: 'INVALID_VIEWER_PREFIX' },
  );
});
