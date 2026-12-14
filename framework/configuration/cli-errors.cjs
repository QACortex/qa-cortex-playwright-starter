'use strict';

// Framework refusals and filesystem errors are expected: the CLI prints only their message.
// Programming errors such as TypeError keep their stack so they can be diagnosed.
function isExpectedError(error) {
  return error instanceof Error && (error.expected === true || error.constructor === Error || typeof error.code === 'string');
}

// Prints a CLI failure and sets exit code 1. syntaxMessage replaces the text of a JSON parse error.
function reportCliError(error, { syntaxMessage } = {}) {
  if (syntaxMessage && error instanceof SyntaxError) console.error(syntaxMessage);
  else if (!isExpectedError(error)) console.error(error);
  else {
    console.error(error.message);
    const { cause } = error;
    if (cause && !isExpectedError(cause) && !(syntaxMessage && cause instanceof SyntaxError)) console.error(cause);
  }
  process.exitCode = 1;
}

// Reports refusals thrown while a launcher validates its selection, before it starts any execution.
// Returns a function that restores default handling once validation is complete.
function reportStartupRefusals() {
  const handler = error => reportCliError(error);
  process.once('uncaughtException', handler);
  return () => process.off('uncaughtException', handler);
}

module.exports = { isExpectedError, reportCliError, reportStartupRefusals };
