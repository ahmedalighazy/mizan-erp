'use strict';

module.exports = {
  rules: {
    'no-cross-module-internals': require('./rules/no-cross-module-internals'),
    'no-db-client-in-modules': require('./rules/no-db-client-in-modules'),
  },
};
