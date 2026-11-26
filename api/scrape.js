import { handleScrape } from "../lib/scrape.js";

// Vercel Function (Node.js runtime, Web-standard handlers).
export const GET = request => handleScrape(request, process.env);
export const POST = request => handleScrape(request, process.env);
