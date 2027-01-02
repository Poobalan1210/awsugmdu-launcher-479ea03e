// What a failed request may tell the caller. The details of an unexpected
// error name tables and internals, so they stay in the logs; a message written
// for the caller is marked with a statusCode or with expose.
//
// Master copy: lambda/shared/. Run `npm run sync` in lambda/ after editing.
const GENERIC = 'Something went wrong. Please try again.';

const safeMessage = (error) => ((error?.statusCode || error?.expose) && error.message) || GENERIC;

module.exports = { safeMessage, GENERIC };
