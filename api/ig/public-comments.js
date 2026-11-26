import { publicComments } from "../../src/public-comments.js";

export default {
  fetch(request) {
    return publicComments(request, { APIFY_TOKEN: process.env.APIFY_TOKEN });
  }
};
