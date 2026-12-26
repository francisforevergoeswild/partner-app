// The storage of the post office, kept in memory. For the local post office and the tests.
// It keeps the same promises as the tables in schema.sql: two seats in a pair, one phone per
// address, and everything of a pair goes when the pair goes.

import { randomUUID } from "node:crypto";

export function memoryStorage() {
  const tables = { pairs: [], people: [], phones: [], notices: [], posts: [], automations: [], uses: [] };
  const copy = (value) => structuredClone(value);
  const add = (table, row) => {
    const kept = { id: randomUUID(), ...copy(row) };
    tables[table].push(kept);
    return copy(kept);
  };
  const change = (table, id, patch) => {
    Object.assign(tables[table].find((row) => row.id === id) ?? {}, copy(patch));
  };
  const drop = (table, gone) => {
    const kept = tables[table].filter((row) => !gone(row));
    const count = tables[table].length - kept.length;
    tables[table].splice(0, Infinity, ...kept);
    return count;
  };
  const losePerson = (person) => {
    drop("phones", (phone) => phone.person_id === person.id);
    drop("notices", (notice) => notice.person_id === person.id);
    drop("posts", (post) => post.person_id === person.id);
    drop("automations", (automation) => automation.person_id === person.id);
    return drop("people", (one) => one.id === person.id) > 0;
  };
  const losePairs = (gone) => {
    for (const pair of tables.pairs.filter(gone)) tables.people.filter((person) => person.pair_id === pair.id).forEach(losePerson);
    return drop("pairs", gone) > 0;
  };

  return {
    ...tables,

    async addPair(row) {
      return add("pairs", row);
    },
    async updatePair(id, patch) {
      change("pairs", id, patch);
    },
    async deletePair(id) {
      return losePairs((pair) => pair.id === id);
    },
    async findInvite(inviteHash) {
      return copy(tables.pairs.find((pair) => pair.invite_hash === inviteHash) ?? null);
    },
    async claimInvite(inviteHash, now) {
      const pair = tables.pairs.find((one) => one.invite_hash === inviteHash && one.invite_expires_at > now);
      if (!pair) return null;
      Object.assign(pair, { invite_hash: null, invite_expires_at: null, completed_at: now });
      return copy(pair);
    },

    async addPerson(row) {
      const taken = tables.people.some((person) => person.pair_id === row.pair_id && person.seat === row.seat);
      return taken ? null : add("people", row);
    },
    async updatePerson(id, patch) {
      change("people", id, patch);
    },
    async findPersonByTokenHash(hash) {
      return copy(tables.people.find((person) => person.token_hash === hash) ?? null);
    },
    async findPerson(id) {
      return copy(tables.people.find((person) => person.id === id) ?? null);
    },
    async listPeople(pairId) {
      return copy(tables.people.filter((person) => person.pair_id === pairId).sort((a, b) => a.seat - b.seat));
    },
    async removePerson(id) {
      return losePerson({ id });
    },
    async listLeaving(before, limit) {
      return copy(tables.people.filter((person) => person.leaving_at && person.leaving_at < before).slice(0, limit));
    },

    async findPhoneByEndpoint(endpointHash) {
      return copy(tables.phones.find((phone) => phone.endpoint_hash === endpointHash) ?? null);
    },
    async savePhone(row) {
      const known = tables.phones.find((phone) => phone.endpoint_hash === row.endpoint_hash);
      const { person_id, subscription, dead_at } = copy(row);
      if (known) Object.assign(known, { person_id, subscription, dead_at });
      else add("phones", row);
      drop("phones", (phone) => phone.person_id === row.person_id && phone.endpoint_hash !== row.endpoint_hash);
    },
    async updatePhone(id, patch) {
      change("phones", id, patch);
    },
    async listPhones(personIds) {
      return copy(tables.phones.filter((phone) => personIds.includes(phone.person_id)));
    },

    async addNotice(row) {
      return add("notices", row);
    },
    async setDelivery(noticeId, delivery) {
      change("notices", noticeId, { delivery });
    },
    async listNotices(personId, since, limit) {
      return copy(tables.notices.filter((notice) => notice.person_id === personId && notice.created_at >= since).reverse().slice(0, limit));
    },
    async removeNotice(id, personId) {
      return drop("notices", (notice) => notice.id === id && notice.person_id === personId) > 0;
    },

    async addPost(row) {
      // Like the tables: a post of somebody who is not there any more cannot be written down.
      if (!tables.people.some((person) => person.id === row.person_id)) throw new Error("this person is not there");
      return tables.posts.some((post) => post.id === row.id) ? null : add("posts", row);
    },
    async findPost(id) {
      return copy(tables.posts.find((post) => post.id === id) ?? null);
    },
    async listPosts({ pair_id, by, type, unopened, since, before, limit }) {
      const found = tables.posts.filter((post) => post.pair_id === pair_id && (!by || post.person_id === by) && (!type || post.type === type) &&
        (!unopened || !post.seen) && (!since || post.created_at >= since) && (!before || (post.created_at <= before.at && post.id !== before.id)));
      const order = (post) => `${post.created_at} ${post.id}`;
      return copy(found.sort((a, b) => (order(a) < order(b) ? 1 : -1)).slice(0, limit));
    },
    async hasPictures(most, pairId) {
      return tables.posts.filter((post) => post.type === "picture" && (!pairId || post.pair_id === pairId)).length >= most;
    },
    async markPostsSeen(ids, pairId, readerId) {
      const theirs = tables.posts.filter((post) => ids.includes(post.id) && post.pair_id === pairId && post.person_id !== readerId);
      for (const post of theirs) post.seen = true;
    },
    async removePost(id, personId) {
      return drop("posts", (post) => post.id === id && post.person_id === personId) > 0;
    },

    async addAutomation(row) {
      const taken = tables.automations.some((one) => one.person_id === row.person_id && one.kind === row.kind && one.place === row.place);
      return taken ? null : add("automations", row);
    },
    async listAutomations(personId) {
      return copy(tables.automations.filter((one) => one.person_id === personId));
    },
    async findAutomationByKeyHash(keyHash) {
      return copy(tables.automations.find((one) => one.key_hash === keyHash) ?? null);
    },
    async updateAutomation(id, personId, patch) {
      const known = tables.automations.find((one) => one.id === id && one.person_id === personId);
      return known ? copy(Object.assign(known, copy(patch))) : null;
    },
    async claimAutomation({ id, key_hash, last_used_at }, patch) {
      const known = tables.automations.find((one) => one.id === id && one.key_hash === key_hash && one.last_used_at === last_used_at);
      return Boolean(known && Object.assign(known, copy(patch)));
    },
    async removeAutomation(id, personId) {
      return drop("automations", (one) => one.id === id && one.person_id === personId) > 0;
    },
    async removeAutomationsOfPlace(personId, place) {
      return drop("automations", (one) => one.person_id === personId && one.place === place);
    },

    async addUse(row) {
      return add("uses", row).id;
    },
    async listUses(who, since, limit) {
      return tables.uses.filter((use) => use.who === who && use.created_at >= since).map((use) => use.created_at).reverse().slice(0, limit);
    },
    async removeUse(id) {
      drop("uses", (use) => use.id === id);
    },
    async forgetUses(who) {
      drop("uses", (use) => who.includes(use.who));
    },

    async forgetOld({ notices, phones, codes, waiting, uses }) {
      drop("notices", (notice) => notice.created_at < notices);
      drop("phones", (phone) => phone.dead_at && phone.dead_at < phones);
      losePairs((pair) => !pair.completed_at && pair.invite_expires_at < waiting);
      for (const pair of tables.pairs) if (pair.invite_hash && pair.invite_expires_at < codes) pair.invite_hash = null;
      drop("uses", (use) => use.created_at < uses);
    },

    async ping() {},
  };
}
