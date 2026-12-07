// waterloo-halls-locks worker entry. The logic lives in handler.js (unit tested with `npm test`).
import { handle } from './handler.js';

export default {
  fetch: (request, env) => handle(request, env),
};
