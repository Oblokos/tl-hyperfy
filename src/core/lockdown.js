/* global lockdown */

lockdown({
  // Keep stack traces reported during development, but avoid exposing untamed
  // Error instances to compartments by default.
  errorTaming: 'safe',
  errorTrapping: 'report',
  unhandledRejectionTrapping: 'report',

  //
  // regExpTaming: 'unsafe',
  // localeTaming: 'unsafe',
  // consoleTaming: 'unsafe',
  // evalTaming: 'unsafeEval',
  // // stackFiltering: ''
  // overrideTaming: 'min',
  // domainTaming: 'unsafe',

  // this is needed for monaco to work correctly.
  // specifically the theming seems to be broken.
  // retained for compatibility until the editor path is validated with a stricter setting.
  __hardenTaming__: 'unsafe',
})
