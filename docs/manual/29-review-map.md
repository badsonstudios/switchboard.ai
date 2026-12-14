<p align="right"><a href="contents.md">☰ Contents</a></p>

# The Review map

> Status: draft. **This is an early version.** It is a first try at showing a
> change as a picture, and it is here so we can find out whether it helps more
> than the list in the Changes tab. It may change a lot, or go away.

The **Review map** tab shows what a session has changed as a tree you read from
left to right: the whole change, then the folders, then the files in each
folder, then the functions in each file that changed. Click a file or a
function and the Changes tab opens on it, at the change.

![The Review map: the change on the left, then folders, then files, then the functions that changed, each box saying added, modified or removed](img/review-map.png)

## Opening it

1. On a session's card, click **Review map**. It is the last tab, after
   **History**.
2. The map is drawn in about a second. The line at the top says how much is on
   it, for example **23 files in 10 folders, 43 functions**.

The tab is greyed out while the session's folder has no changes that are not
committed yet. Hover over it and it says so.

## Reading the map

Each box is one thing, and its left edge and its words say what happened to it:

| You see | It means |
|---|---|
| **added** (green edge) | new in this change |
| **modified** (blue edge) | there before, and changed |
| **removed** (red edge) | deleted by this change |
| **+12 −3** | lines added and removed in that box |
| **TS**, **TSX**, **MD** | the kind of file |

- **Folders** come first, in the order of their paths. **(top level)** is the
  files at the top of the project.
- **Functions** are shown only for TypeScript and JavaScript files. A Markdown,
  JSON or other file stops at the file. Hover over it to see why.
- In a test file, each top-level `describe` or `test` block is shown the way a
  function is, with its title.
- Only functions that changed are on the map. A file with 100 functions and one
  change shows one box under it.
- **Outside functions** collects the changes that are not inside any function:
  imports, types, settings at the top of a file. Click it to go to the first
  one.

## Folding

- Click the small **▾** on a box to fold away what is under it. A folded box
  shows how many things are hidden, for example **+4**. Click **▸** to open it
  again.
- **Fold to folders** folds everything down to one box per folder.
  **Unfold all** opens everything again.

## Going to the change

Click any file or function box. The card switches to the **Changes** tab, picks
that file in the list, and scrolls the diff so the change is near the top. From
there everything the Changes tab does works as usual. Click **Review map** to go
back; the map is drawn again.

## Good to know

- **The map is worked out on your computer**, from git and from reading the
  code. It does not ask Claude anything and uses none of your plan.
- **It shows changes that are not committed yet**, the same ones the Changes tab
  shows. Once a session commits its work there is nothing to map: if you are on
  the tab, **Draw again** says so; otherwise the tab greys out. Showing a whole
  branch is a likely next step.
- **It does not update by itself.** It is drawn when you open the tab. If the
  session has carried on working, click **Draw again**. Hover over the line at
  the top to see how long it took.
- **Folding is not remembered** when you leave the tab.
- A renamed function or file shows as one **removed** and one **added**.
- Very large files, or files that are not text, are on the map but are not split
  into functions.

## If something goes wrong

- **"The map could not be drawn"** — the reason is in brackets. The Changes tab
  still shows every change. Click **Draw again** to try once more.
- **A file shows no functions** — hover over it. Either it is not TypeScript or
  JavaScript, it is too large, or it could not be read as code (for example it
  is half-way through being edited).
- **The tab is greyed out but you know the session changed things** — it has
  probably committed them. Look in the **History** tab.

---

[← Back to Contents](contents.md)
