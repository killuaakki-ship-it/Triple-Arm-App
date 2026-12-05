import assert from 'node:assert/strict';
import { test } from 'node:test';
import { game } from '../dist/server/game.js';

test('switch control validates the device type and confirms the resulting state', async () => {
  const requests = [];
  let actualValue = false;
  let type = 2;
  const fake = async fields => {
    requests.push(fields);
    if (fields.setEntityValue) {
      actualValue = fields.setEntityValue.value;
      return { success: {} };
    }
    return { entityInfo: { type, payload: { value: actualValue, items: [] } } };
  };
  let service = game(() => fake, () => null);
  await assert.rejects(service.switchDevice(7, true), { message: 'NOT_A_SMART_SWITCH' });
  assert.equal(requests.filter(request => request.setEntityValue).length, 0);
  type = 1;
  service = game(() => fake, () => null);
  const result = await service.switchDevice(7, true);
  assert.equal(result.value, true);
  assert.equal(requests.filter(request => request.setEntityValue).length, 1);
});
