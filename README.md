# Thought Board

A mind map that looks and works like a cork bulletin board: pin up paper, tie it together with string.

Use it at https://pymite-thought-board.vercel.app, or open `index.html` in a browser. There is no server and nothing to install.

- **Boards:** keep as many as you like. Rename one on the brass plate; the arrow beside the name lists them all.
- **Paper:** notes, index cards, tape labels, photos, videos, sound, files, web and YouTube links, and cards that open another board.
- **Strings:** drag from pin to pin. Click a string to recolour, label or cut it, or drag its round grips to tie an end somewhere else.
- **Sharing:** as a web page, a link, a picture or a `.corkboard` file. None of them need a server.

Press `?` in the app for every shortcut.

## Files

- `index.html` - the page: board, frame, ledge, dialogs
- `css/board.css` - how everything looks (paper, pin and string colours are at the top)
- `js/textures.js` - draws the cork and wood
- `js/store.js` - saving in the browser, checks on incoming boards, the starter board
- `js/files.js` - `.corkboard` files (format described at the top), share links, web pages, pictures
- `js/app.js` - papers, pins, strings, boards, dragging, keyboard
- `js/page.js` - **generated**: the whole app in one string, used by Share > Web page

After changing the HTML, CSS or JS, run `node tools/bundle.mjs` so shared web pages get the change too.

Hosted at https://pymite-thought-board.vercel.app as plain static files (`vercel deploy --prod`). If it moves, change `HOME` in `js/app.js`, which is where links made from a copy on disk point.

Fonts are bundled: Patrick Hand (OFL 1.1), Special Elite and Permanent Marker (Apache 2.0).
