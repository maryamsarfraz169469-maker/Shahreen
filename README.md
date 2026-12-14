# Birthday Drone Show (Next.js)

1. `npm install && npm run dev` to test, then push to GitHub / import in Vercel (or `npx vercel --prod`).
2. Settings (names, speed, number of drones, timeline): `lib/config.js`.
   - `introSpeed: 1.5` -> drones fly into the first face 1.5x faster
   - `showSpeed: 1.3`  -> text / cake / heart / face-again are 1.3x faster
   - `timeline.face: 9` -> how long the face stays (unchanged)
3. Music: `public/birthday.mp3` (a Happy Birthday tune is included; replace it with any song, same file name).
   The song starts together with the show. Browsers block autoplay with sound, so it starts muted and
   switches the sound on at the first tap/touch anywhere. If the browser allows it, it plays with sound at once.
4. Another face: crop the photo tight on the face and save it as `public/face.jpg`; make the icons/share image
   again from it (`favicon.ico`, `icon*.png`, `apple-icon.png`, `og-birthday.jpg`).
5. WhatsApp caches link previews. After deploying, share the link with a new ending (e.g. `https://yoursite.vercel.app/?v=2`)
   to see the new face preview. If the preview does not show, check that the link is the production URL.
