# Changing something

Good to have you here. This stays a small app on purpose, so please read this page first. It is short.

## How it is made

- No build step and no packages. Plain HTML, CSS and JavaScript modules, the way the browser gets them.
- Node.js is only needed for the tests and for trying the app on your computer. It was made with version 26.
- The post office is one file without imports, so anybody can paste it into Supabase.

## Try it, and test it

```
node tools/local-post-office.mjs
node --test
```

The first one runs the whole app on your computer, with two people in two tabs. The second one runs the
tests. They need no connection. All of them have to pass, and a change in behavior needs a test.

## What a change must not break

1. **Nothing is a guess.** A notice is something a person said, or something their phone knows for a fact.
   No "probably asleep", and nothing made up when it is quiet.
2. **Each person shares by their own choice, from their own phone.** Nobody can turn it on for the other one.
3. **A pause is visible.** The partner sees that sharing is paused.
4. **No map, no position, no trail.** A place is a name that somebody typed.
5. **One button deletes everything a person ever sent.** Whatever you add to the tables has to go with it.
6. **Silence is shown the way it is.** "Last heard 3 hours ago" is fine.
7. **A dead line is shown.** When notifications stopped on a phone, both people can see it.

And a few that follow from them:

- Nobody is ever told whether something was opened.
- The app talks to its own page and its own post office, and to nobody else. No fonts, scripts or counters from elsewhere.
- The page "What this app knows about you" is true, word for word. If your change makes a sentence wrong, change
  the sentence too. `test/privacy.test.mjs` stops a new column that nobody told people about.
- "No data" is never sent by itself. A phone without data cannot know that it is telling the truth.
- Words from another person only get on the page as text. The app has one place that reads markup, and it never gets them.

## Words

Every sentence lives in `js/texts.js`. Short, warm and plain. No tech words, no exclamation marks in notices,
no long dashes. Read it once more as somebody who is worried about the person at the other end.

## Where things are

The README has a map of the files. A new file in `js/` has to be added to the list in `sw.js`. A test
reminds you.

Found a hole? Please read `SECURITY.md` first.
