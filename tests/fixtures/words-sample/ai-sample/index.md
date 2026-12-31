---
title: A sample post about a small tool
date: 2026-12-24
published: true
description: Fixture for the authorship labels. Never copied into src/words.
image: images/card.webp
image_alt: A plain lilac block, standing in for a post picture.
intro: |
  I built this little tool over a weekend because I kept losing track of my own notes. I did not write most of what follows. I pointed an AI model at the repo and asked it to explain how the thing works, then I read it and kept what was true.
body_by: ai
ai_model: Claude
---

## How it works

The tool reads a folder of markdown files, builds an index of the headings, and writes a single page you can search. Everything runs locally and nothing leaves the machine.

The index is rebuilt on every save. A small file watcher triggers the rebuild, and the page reloads itself when it finishes.

## What I would change

Search ranks by heading depth only. A scoring pass that weighs recent edits would surface current notes first, at the cost of one extra pass per rebuild.
