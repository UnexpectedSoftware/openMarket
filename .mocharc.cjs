module.exports = {
  require: [
    '@babel/register',
    './src/test/openMarket/support/propertyConfig.js',
    './src/test/propertyHooks.cjs'
  ],
  retries: 2,
  exit: true,
  timeout: 10000
};
