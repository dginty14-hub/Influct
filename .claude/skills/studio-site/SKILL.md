---
name: studio-site
description: Build or redesign a website or landing page that looks designed for one specific brand, using a brand file, a layout library, tested motion recipes and a browser screenshot loop that catches errors before delivery. Use when asked to build, design, restyle or improve a website, landing page, homepage, portfolio or marketing page.
argument-hint: "[what to build, and for whom]"
---

# Studio Site

Four inputs, in this order: brand, layout, motion, proof. Do not write page code
before the brand and layout steps are settled, and do not call the page finished
until the check in step 5 passes and you have looked at the screenshots.

`<skill>` below means the folder that holds this file.

## 1. Brand

Look for `BRAND.md` at the project root.

- **It exists:** follow it. It outranks every suggestion in this skill.
- **It is missing:** copy `<skill>/assets/BRAND.template.md` to `BRAND.md` and fill it
  from what is available: the request, an existing site, a logo, supplied files.
  Ask the user, in one message, only for facts you cannot infer and that would
  change the design. Mark anything you chose yourself as `(proposed)`.

Never invent facts about the business: no made-up testimonials, client logos,
statistics, prices, awards or addresses. Where one is needed, leave a marked
placeholder (`[CLIENT QUOTE]`) and list it when you deliver. The check fails on
leftover placeholders on purpose; see step 5.

## 2. Layout

Read `<skill>/references/layouts.md`. Choose one hero and three to five sections
because the content calls for them. Then write a plan of ten lines or fewer:

- the one action a visitor should take
- palette, with a role for each color
- typefaces, with a role for each
- the hero, and the sections in order
- the signature: the one element people will remember

Test the plan: would it suit a competitor if you swapped the name? If so, change
the hero or the signature until it would not.

## 3. Build

Use the project's existing stack. In an empty project, write plain HTML, CSS and
JS with no build step.

- Put the brand colors, type scale and spacing in CSS custom properties. Components
  use the variables, not raw values.
- Write real copy for this business. Headlines say something specific.
- Build at 390px wide first, then widen.
- Use semantic elements, one `h1`, visible focus styles and labelled inputs.
- Set `width` and `height` on images so the page does not jump.

If other design skills are available (`frontend-design`, `impeccable`,
`ui-ux-pro-max`), load at most one for extra depth. This skill's order of work and
`BRAND.md` still apply.

## 4. Motion

Read `<skill>/references/motion.md`. Use one signature moment, plus small feedback
on things people click. Content must be readable with JavaScript off and with
reduced motion on.

## 5. Proof loop

Run the check against a file or a running dev server:

```bash
node <skill>/scripts/check.cjs <file-or-url> --out <scratch-dir>
```

It opens the page at phone, tablet and desktop widths, saves screenshots, and
exits 1 on errors. It needs Playwright; if that is missing it says how to install it.

Repeat until done:

1. Fix every `ERROR`. Read every `WARN` and fix it or know why it is fine.
2. **Open the screenshots and look at them.** The script cannot see ugly. Judge:
   - Is the main action obvious within a second?
   - Does anything collide, clip, or leave a hole?
   - Is the hierarchy clear, or is everything the same size?
   - Does the phone version look designed, or merely stacked?
   - Does it match `BRAND.md`, and does the signature land?
   Full-page shots are taken from the top, so scroll-linked effects appear in their
   starting state. Judge the finished state in `reduced-motion-full.png`, and scroll
   the live page to judge the effect itself.
3. Write down the three weakest things you saw, fix them, and run it again.

Do at least two rounds. Stop when a round finds nothing worth fixing; after five,
stop and report what remains. Never quiet the check by hiding content or weakening
the script. If the only errors left are placeholders waiting on the user, say so.

Click through menus, forms and tabs yourself: the script does not operate them.

## 6. Deliver

Report briefly: what was built and how to open it, the final check result, any
placeholders or `(proposed)` brand choices to confirm, and anything not tested.
