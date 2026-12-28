# UI component notices

This application includes adapted components from the following projects. Existing dependency licenses remain with their respective packages.

## React Bits — Spotlight Card, Tech Text, Branched Menu, Bounce Cards, Squish Switch, Rubber Segment, Swipe Row, Swipe Toast, Lattice Loader, Counter, Pulse Heart, Specular Button, Call Chip, Status Mark, Bell Toggle, Sling Button and Fold Send

Source: https://github.com/DavidHDev/react-bits

Bounce Cards is adapted to accessible district links, responsive layouts and the original native spring model with position-based pointer picking. Squish Switch is adapted to a controlled bilingual toggle with CSS squash and stretch. Sources: https://reactbits.dev/components/bounce-cards and https://reactbits.dev/c/micro/squish-switch (reviewed 2026-10-26).

Rubber Segment is adapted from the official TypeScript/CSS registry at https://reactbits.dev/r/RubberSegment-TS-CSS.json (reviewed 2026-10-31), documented at https://reactbits.dev/micro/rubber-segment. It retains the independent thumb-edge springs, stretch, squash, drag and keyboard interaction. The site adaptation adds a server-rendered selection fallback, native click/assistive activation, live reduced-motion cleanup, responsive soft sage/ivory styling and compatibility with the existing LazyMotion provider.

Swipe Row is adapted from the official TypeScript/CSS source at https://github.com/DavidHDev/react-bits/tree/main/src/ts-default/Micro/SwipeRow (reviewed 2026-11-05). It retains the action rail, rubber resistance, full-swipe commit, spring snapping and keyboard actions.

Swipe Toast is adapted from https://github.com/DavidHDev/react-bits/blob/main/src/ts-default/Micro/SwipeToast/SwipeToast.tsx. It retains the downward drag and flick, rubber resistance and pausable countdown line. The app uses native animation and localized controls in its notification host.

Lattice Loader is adapted from the official TypeScript/CSS source at https://github.com/DavidHDev/react-bits/tree/main/src/ts-default/Micro/LatticeLoader (reviewed 2026-11-05). It retains the lattice patterns, staggered cell animation and completion/error marks. The session-loading adaptation uses translated visible status text, compact responsive sizing, a static reduced-motion fallback and no elapsed-time polling.

Counter is adapted from the official TypeScript/CSS source at https://github.com/DavidHDev/react-bits/tree/main/src/ts-default/Components/Counter (reviewed 2026-11-06). It retains the odometer digit springs and adds a live reduced-motion fallback. Listing uploads use it for actual progress, elapsed time and the inactivity countdown.

Pulse Heart is adapted for the homepage favourite control (reviewed 2026-11-24). It keeps the shrink, flip, rebound and beat timing. The listing button keeps its existing heart icon, colours, chrome and saved-home persistence. Like counts and the default pink and charcoal palette are not used.

Specular Button is adapted from https://reactbits.dev/components/specular-button (reviewed 2026-12-19). The adaptation uses a masked CSS rim highlight with automatic rotation and pointer steering, themed copper/gold tints, native button semantics and reduced-motion support.

Call Chip (https://reactbits.dev/micro/call-chip, reviewed 2026-12-20) is adapted for the upload indicator, with an elapsed timer, a timed background fill, a real-byte progress bar, an indeterminate server-verification sweep and a success wash.

Bell Toggle (https://reactbits.dev/micro/bell-toggle, reviewed 2026-12-28) is adapted for the live chat button. Only its settling swing and label change are used, with the site's own chat icon.

Status Mark (https://reactbits.dev/micro/status-mark, reviewed 2026-12-20) is adapted for listing upload confirmation. Its progress arc closes into a circle, followed by the drawn check stroke and a brief settling animation.

Fold Send (https://reactbits.dev/micro/fold-send, reviewed 2026-12-28) is adapted from component source supplied by the project owner on 2026-12-24. It is used for the feedback form with native submit semantics, theme colours, localized labels and reduced-motion support.

Feedback Widget is adapted from component source supplied by the project owner on 2026-12-24; its upstream source and license were not included. The site keeps its drawer, tab outline and spring motion, and its Bugs and Ideas choices, with the site's own form, translations and theme colours.

Sling Button (https://reactbits.dev/micro/sling-button, reviewed 2026-12-28) is adapted from component source supplied by the project owner on 2026-12-24. The customer live chat uses its pull-and-release, press feel and launch burst on the existing send button, with a shorter pull that fits the chat window. A tap or the keyboard still sends.

The following notice is retained from the upstream `LICENSE.md` reviewed on 2026-10-22:

```text
MIT + Commons Clause License Condition v1.0

Copyright (c) 2026 David Haz

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, and distribute the Software **as part of an application, website, or product**, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

## Commons Clause Restriction

You may use this Software, including for any commercial purpose, **so long as you do not sell, sublicense, or redistribute the components themselves-whether alone, in a bundle, or as a ported version.**

The same restriction covers the React Bits tools (Background Studio, Texture Lab, Shape Magic, Center Stage, Sound Lab and any tools added later) and the sounds in the sound library. **You may not sell, sublicense, or redistribute the tools or the sounds themselves, or offer the tools or a substantially similar copy of them as a hosted service-whether alone, in a bundle, or as a ported version.**

What you make with the tools is yours to use. You can use exported code, images, videos, and audio files in any personal or commercial application, website, or product, including paid ones. **You may not sell or redistribute the exports on their own, either individually or as the product itself, such as a sound, texture, background, or template pack.**

## No Warranty

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Magic UI — Blur Fade, Number Ticker, Shiny Button, Pulsating Button and Animated Beam

Source: https://github.com/magicuidesign/magicui

Pulsating Button: https://magicui.design/docs/components/pulsating-button (reviewed 2026-12-28). Its ring is rewritten in CSS for the live chat button and shows only while a reply is unread.

Animated Beam: https://magicui.design/docs/components/animated-beam and the official `apps/www/registry/magicui/animated-beam.tsx` (reviewed 2026-12-28). It is redrawn with CSS lines and a CSS mask for the storage cleanup diagram. The light repeats down the steps while the section is open and stays off with reduced motion.

Shiny Button: https://magicui.design/docs/components/shiny-button and the official `apps/www/registry/magicui/shiny-button.tsx` (reviewed 2026-10-27). It follows the owner's ICUE People app `ShinyButton/ShinyButton.jsx` and CSS reference: transparent pill, cyan border sweep and the actual animated label mask. The reference spring runs through the site's existing Motion/LazyMotion provider. Mouse hover and visible keyboard focus trigger a single sweep; touch devices get one sweep every 60 seconds while visible. Native links and buttons, offscreen cleanup and reduced-motion handling are retained.

```text
MIT License

Copyright (c) Magic UI

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Motion Primitives — Animated Background, Disclosure and Morphing Popover

Source: https://github.com/ibelick/motion-primitives

Morphing Popover (https://motion-primitives.com/docs/morphing-popover, reviewed 2026-12-28) is the model for the live chat window. The site version uses native animation and keeps the window mounted while closed.

Attribution: ibelick and the Motion Primitives contributors. The upstream README declares the project MIT licensed; the reviewed component files contain no additional copyright header. The applicable MIT permission and warranty text is reproduced below.

```text
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## SnowGlobe and NeonLogo

The apartment photo uses the supplied SnowGlobe flake distribution, motion and soft point sprites. The greeting adapts the supplied NeonLogo text field, colour palette lookup and illumination wave. The two effects share one transparent rendering surface.

## Supplied messaging SVGs

`public/svg/WhatsApp.svg` and `public/svg/Zalo.svg` were supplied by the website owner. Their embedded attribution comments are retained. The WhatsApp SVG identifies its icon geometry as Font Awesome Free 6.7.2 under CC BY 4.0: https://fontawesome.com/license/free.


## Be Vietnam Pro web fonts

Source: https://github.com/google/fonts/tree/main/ofl/bevietnampro

The official Regular, Medium, SemiBold and Bold files are self-hosted as WOFF2 web fonts. Their glyphs are retained, including Vietnamese precomposed letters and combining marks. Copyright notices and the full SIL Open Font License are retained in [public/fonts/Be-Vietnam-Pro-LICENSE.txt](public/fonts/Be-Vietnam-Pro-LICENSE.txt).
