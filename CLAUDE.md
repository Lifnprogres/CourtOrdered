# CourtOrdered.me storefront design

Use the `claude-design` branch for this design pass. The branch starts from the storefront redesign with English and Español support.

- Create a bright, spacious homepage with a clean header, course search, the language selector, and sign-in.
- Make Recommended classes and Choose your course easy to scan. Use large category tiles with original CourtOrdered.me visuals, generous spacing, and short information breaks between sections.
- Give each topic its own page. Show its course lengths in a horizontal row that supports touch scrolling and labeled arrow buttons.
- Keep the catalog’s real prices and availability. Keep both storefront languages and the existing enrollment and court-acceptance flow.
- Start with `src/Storefront.jsx` and `src/storefront.css`. The header is in `src/main.jsx` and storefront translations are in `src/store-language.js`.
- Check the desktop and mobile layouts and run the build before handing back the branch for review.

## Local preview

Use Node.js 22 or newer. Run `npm install`, then `npm run build`, then `npm start`. Open `http://localhost:3001` in a browser. The default local server uses demo mode.
