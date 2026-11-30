import { createHandler } from './http.mjs';

export default {
  fetch(request, env) {
    return createHandler({ allowedOrigin: env.FIGURE_RESEARCH_ORIGIN })(request);
  }
};
