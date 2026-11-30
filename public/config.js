// App configuration. Edit this file, no build step needed.
export default {
  APP_VERSION: '1.0.0',

  // 'local'    -> everything in this browser's localStorage + seed data (works with zero setup)
  // 'rest'     -> talks to the reference backend in /backend (or your own API with the same endpoints)
  BACKEND: 'local',
  REST_BASE_URL: 'http://localhost:3000/api',
  ANALYZE_URL: '/api/analyze',

  // Demo-only PIN for the authority dashboard in 'local' mode.
  // In 'rest' mode the server checks its own ADMIN_PIN env var instead.
  ADMIN_PIN: '1234',

  // Demo mode lets desktop testers confirm drops without standing next to a bin:
  // the geofence uses a simulated position (changeable in Settings).
  // Set to false for a real pilot so the device's GPS is used.
  DEMO_MODE_DEFAULT: true,

  // The AI model that runs in the browser. See README "Swap in your own model".
  //   { type: 'coco-ssd' }                                   instant, 80 everyday objects
  //   { type: 'teachable-image', url: 'https://teachablemachine.withgoogle.com/models/XXXX/' }
  //   { type: 'your-own-name' }                              after registerModel('your-own-name', {...})
  MODEL: { type: 'coco-ssd', url: '' },
};
