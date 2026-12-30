import baseConfig from './commitlint.config.mjs'

const allowedTypes = baseConfig.rules['type-enum'][2]
const pullRequestTypes = allowedTypes.filter(type => type !== 'prototype')

export default {
  ...baseConfig,
  rules: {
    ...baseConfig.rules,
    'type-enum': [2, 'always', pullRequestTypes],
  },
}
