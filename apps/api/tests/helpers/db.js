// Small prepare().get/all/run wrapper so tests can write `?` placeholders.
import { query } from '../../src/db.js';

function toPostgres(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

export const db = {
  prepare(sql) {
    const exec = (...args) => {
      const named = args.length === 1 && args[0] !== null && typeof args[0] === 'object';
      return query(toPostgres(sql), named ? args[0] : args);
    };
    return { run: exec, all: exec, get: async (...args) => (await exec(...args))[0] };
  },
};
