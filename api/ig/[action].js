import { handleInstagram } from "../../lib/instagram.js";

// Vercel Function for /api/ig/login, /callback, /status, /logout, /find, /comments, /replies.
export const GET = request => handleInstagram(request, process.env);
export const POST = request => handleInstagram(request, process.env);
