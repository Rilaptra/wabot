// __mocks__/chalk.ts

// A very basic mock for chalk.
// It returns an object where each chalk style (e.g., .red, .bold)
// is a function that just returns the input string.
// This allows code using chalk.style('message') to run without error.

// All the properties that were part of the unused 'chalkMock' object are removed.
// The Proxy below is sufficient for a basic mock.

// Use a Proxy for more flexible chaining and property access
const handler = {
  get: function(target: any, prop: string | symbol) {
    if (prop === 'level') return 0;
    if (prop === 'supportsColor') return false;
    // Return a function that returns the input string for any style property
    // This allows chalk.anything(text) to work.
    // And for chaining, it returns the proxy itself.
    return (...args: any[]) => {
      if (args.length === 1 && typeof args[0] === 'string') {
        return args[0]; // If it's called like chalk.red('text'), return 'text'
      }
      return new Proxy(target, handler); // For chaining like chalk.red.bold - important: return proxy of target
    };
  },
  // Handle chalk('text')
  apply: function(target: any, thisArg: any, argumentsList: any[]) {
    if (argumentsList.length === 1 && typeof argumentsList[0] === 'string') {
      return argumentsList[0];
    }
    return new Proxy(target, handler); // important: return proxy of target
  }
};

// The target for the Proxy can be a function to allow chalk('text')
function chalkTargetFunction(...args: any[]) {
  if (args.length === 1 && typeof args[0] === 'string') {
    return args[0];
  }
  return new Proxy(chalkTargetFunction, handler);
}

export default new Proxy(chalkTargetFunction, handler);
