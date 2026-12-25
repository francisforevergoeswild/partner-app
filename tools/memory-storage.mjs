// The storage of the post office, kept in memory. For the local post office and the tests.

import { randomUUID } from "node:crypto";

export function memoryStorage() {
  const devices = [];
  const events = [];
  const copy = (value) => structuredClone(value);
  return {
    devices,
    events,
    async addDevice(row) {
      const device = { id: randomUUID(), ...copy(row) };
      devices.push(device);
      return copy(device);
    },
    async updateDevice(id, patch) {
      Object.assign(devices.find((d) => d.id === id) ?? {}, copy(patch));
    },
    async findDeviceByTokenHash(hash) {
      return copy(devices.find((d) => d.token_hash === hash) ?? null);
    },
    async listRoomDevices(room) {
      return copy(devices.filter((d) => d.room === room));
    },
    async forgetEndpoint(endpointHash) {
      for (const d of devices) if (d.endpoint_hash === endpointHash) Object.assign(d, { subscription: null, endpoint_hash: null });
    },
    async countDevicesSince(since, enough) {
      return Math.min(enough, devices.filter((d) => d.created_at >= since).length);
    },
    async addEvent(row) {
      const event = { id: randomUUID(), ...copy(row) };
      events.push(event);
      return copy(event);
    },
    async setDelivery(eventId, delivery) {
      Object.assign(events.find((e) => e.id === eventId) ?? {}, { delivery: copy(delivery) });
    },
    async countEventsSince(deviceId, since, enough) {
      return Math.min(enough, events.filter((e) => e.device_id === deviceId && e.created_at >= since).length);
    },
    async listRoomEvents(room, limit) {
      return copy(events.filter((e) => e.room === room).reverse().slice(0, limit));
    },
    async ping() {},
  };
}
