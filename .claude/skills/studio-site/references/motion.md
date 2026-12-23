# Motion recipes

Rules for all of them:

- One signature moment per page. Everything else is feedback on an action.
- Animate `transform`, `opacity` or `clip-path`. Not width, height, top or left.
- Feedback 120-200ms, panels 200-350ms, signature 600-1000ms.
- The page's resting state in CSS is the visible one. Motion is added on top, so
  nothing stays hidden if a script fails.

```css
:root {
  --ease-out: cubic-bezier(.16, 1, .3, 1);
  --ease-in-out: cubic-bezier(.65, 0, .35, 1);
}
```

## Signature moments (choose one)

### Headline rise
Best with a Statement hero. Wrap each line in `<span class="line"><span>...</span></span>`.

```css
.line { display: block; overflow: clip; overflow-clip-margin: .15em; }
.line > span { display: block; }
@media (prefers-reduced-motion: no-preference) {
  .line > span { animation: rise .9s var(--ease-out) backwards; }
  .line:nth-child(2) > span { animation-delay: .09s; }
  .line:nth-child(3) > span { animation-delay: .18s; }
}
@keyframes rise { from { transform: translateY(115%); } }
```

### Image unveil
Best with a strong photo.

```css
@media (prefers-reduced-motion: no-preference) {
  .unveil { animation: unveil 1s var(--ease-in-out) backwards; }
}
@keyframes unveil { from { clip-path: inset(0 0 100% 0); } }
```

### Scroll-linked drawing
Best for a process or a route. Set `pathLength="1"` on the SVG path. Browsers
without scroll timelines show the finished line.

```css
@supports (animation-timeline: view()) {
  @media (prefers-reduced-motion: no-preference) {
    .draw path {
      stroke-dasharray: 1;
      animation: draw linear both;
      animation-timeline: view();
      animation-range: entry 30% cover 60%;
    }
  }
}
@keyframes draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
```

### Reveal on scroll
Use on one key section, not every section. The hiding class is added by script, so
the content is visible without JavaScript.

```css
.will-reveal { opacity: 0; transform: translateY(24px); }
.will-reveal.is-in {
  opacity: 1; transform: none;
  transition: opacity .6s var(--ease-out), transform .6s var(--ease-out);
}
```

```js
if ('IntersectionObserver' in window &&
    matchMedia('(prefers-reduced-motion: no-preference)').matches) {
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
    }
  }, { threshold: 0.15 });
  document.querySelectorAll('[data-reveal]').forEach((el) => {
    if (el.getBoundingClientRect().top > innerHeight) {
      el.classList.add('will-reveal');
      io.observe(el);
    }
  });
}
```

## Feedback

### Button press

```css
.button { transition: transform .15s var(--ease-out), background-color .15s; }
.button:active { transform: scale(.97); }
.button:focus-visible { outline: 3px solid currentColor; outline-offset: 3px; }
```

### Link underline

```css
.link {
  color: inherit;
  text-decoration: underline 1px;
  text-underline-offset: .15em;
  transition: text-underline-offset .2s var(--ease-out);
}
@media (hover: hover) { .link:hover { text-underline-offset: .35em; } }
```

### Image zoom inside a frame

```css
.frame { overflow: hidden; }
.frame img { transition: transform .5s var(--ease-out); }
@media (hover: hover) { .frame:hover img { transform: scale(1.03); } }
```

## Reduced motion safety net

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
    scroll-behavior: auto !important;
  }
}
```
