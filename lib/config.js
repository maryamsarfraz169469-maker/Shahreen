// ============================================================
//  EVERYTHING YOU MAY WANT TO CHANGE LIVES IN THIS FILE
// ============================================================
export const CONFIG = {
  name: 'SHAHREEN',                                   // drone-written under the face + inside the heart
  headline: 'Happy Birthday, Shahreen!!',             // glowing caption at the top
  textLinesWide: ['HAPPY BIRTHDAY', 'SHAHREEN!!'],    // laptop / landscape
  textLinesTall: ['HAPPY', 'BIRTHDAY', 'SHAHREEN!!'], // phone / portrait

  // Files in /public. face.jpg is already cropped tight on the face (small = loads fast on phones).
  // To use another photo: crop it on the face and save it as public/face.jpg
  imageSrc: '/face.jpg',
  audioSrc: '/birthday.mp3',

  // Photo crop (fractions of the image, 0..1). face.jpg is pre-cropped, so use the whole image.
  crop: { x0: 0, y0: 0, x1: 1, y1: 1 },

  // 'oval'     : soft oval portrait (best for busy / non-white backgrounds)  <- default
  // 'auto'     : removes a plain background, falls back to oval if it is busy
  // 'removeBg' : always remove plain background (use for white-background photos)
  // 'none'     : whole rectangle
  faceMask: 'oval',
  bgTolerance: 26,

  // More drones = sharper face. (mobile used to be 3000, which made the face dim and unreadable)
  drones: { desktop: 8000, mobile: 6200, nameDesktop: 420, nameMobile: 300 },
  droneSize: 0.0033,

  // Speed. introSpeed: drones flying into the FIRST face (4.5x the original speed).
  // showSpeed: every stage after the face (text, cake, heart, face again) is 1.7x faster than the original.
  // The face HOLD time (timeline.face) is unchanged on purpose.
  introSpeed: 1.8,   // = 4.5 x 0.4  (first face: slower, so you can see it form)
  showSpeed: 2.3,    // = 2.55 x 0.9 (everything after the first face)

  // Timeline in seconds at normal speed (the engine divides by the speeds above).
  // After the face, text -> cake -> heart -> face loops forever.
  timeline: { swarm: 0.9, sphere: 1.5, cloud: 0.7, face: 6, text: 6, cake: 6, heart: 5 },

  rainbow: ['#ff4d6d', '#ffb703', '#fff3b0', '#4cc9f0', '#b388ff', '#ff4d6d'],
  balloonColors: ['#ff4d6d', '#ffb703', '#4cc9f0', '#b388ff', '#80ed99', '#ff8fab', '#ffd166', '#4895ef'],
};
