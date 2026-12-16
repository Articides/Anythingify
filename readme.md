# Morphify

A client-side web application that rearranges every pixel from a source image into any target reference image using minimal pixel movement.

## Features
- **Custom or Preset Images:** Upload any source and target image, or test instantly with built-in presets.
- **Perceptual CIELAB + Edge-Weighted Solver:** Runs in a background Web Worker so the UI stays responsive.
- **Particle Physics Animation:** Real-time spring attraction and neighbor repulsion with **Pause**, **Reverse**, and **Speed** controls.
- **Client-Side GIF Export:** Download your morph animation directly as `morphify.gif`.