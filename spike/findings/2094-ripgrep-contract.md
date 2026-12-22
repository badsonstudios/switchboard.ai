# Issue 2094: what ripgrep really does

Probe: `node spike/probes/2094/rg-contract.cjs`. ripgrep 15.0.0 from
`@vscode/ripgrep` 1.18.0, Windows 11, 2026-12-21.

## What the Search view is built on

| Question | Answer |
|---|---|
| A query that looks like an option, `-e` and `--` | it is the text; so is `--regexp=<text>` in one argument |
| A glob that looks like an option, `--glob=<text>` | it is a glob |
| A glob that climbs (`../outside/**`) | matches nothing: globs filter the walk, they do not start one |
| A junction inside the folder | not followed, also when a glob names it |
| A folder that is not a repository | `.gitignore` is not obeyed, as in git |
| **An include glob and an ignored file** | **the file is searched.** Any glob without `!` outranks every ignore rule |
| UTF-8 with a mark, UTF-16 | converted; the offsets do not count the mark, and are into the UTF-8 text |
| A line that is not UTF-8 | `bytes` (base64) instead of `text` |
| A file with a NUL in it | skipped as binary when the NUL is early; when it is hundreds of KB in, the matches before it are reported |
| `x*` | every line once, with empty matches; it ends |
| Nothing found / a bad pattern / a bad glob | exit 1 / exit 2 and `regex parse error` / exit 2 and `error parsing glob` |
| `\n` in a pattern | its own engine refuses it; `--engine=auto` goes on to PCRE2, which finds nothing and says nothing |
| A file that cannot be read, or PCRE2's own limit in one | said on stderr, exit 2, **and** a `summary` message; after a bad pattern there is no `summary` |
| A folder too long to start in (over about 260 characters), or gone | `ENOENT`, as for a missing program; the pipes give `ENOTCONN` |
| Look-behind | refused by its own engine; `--engine=auto` uses PCRE2 for that pattern only |
| `needle$` in a Windows file | matches only with `--crlf` |

So: includes are matched in our own code, after ripgrep has applied git's rules;
excludes go to ripgrep as `--iglob=!…`.

## How fast

This repository, best of three, the bare program:

| | in the order found | `--sort=path` |
|---|---|---|
| `openDocument` | 123 ms | 386 ms |
| `the` | 0.8 s | 8 s |

`--sort` uses one thread, so the view sorts what arrives.

## What a hostile file costs

Every match of a line is listed in its message, so a line of `a`s is forty times as
long in the output as in the file, and a file's matches are held until it is done.

| | |
|---|---|
| Memory, files of one 5 MB line, `a` | 1.3 GB with 4 threads, 0.6 GB with 2 |
| The same with 19.8 MB files | 4.7 GB with 4 files |
| Main, 2,400 lines of 15,000 `a`s | longest stall 0.1 s; a cancel arrives 6 ms late |
| Time on this repository with 1, 2, 4, 8 threads | 1.2, 0.4, 0.3, 0.3 s |

So: files over 5 MB are left out, four threads, and main cuts the list and pauses.

## What it adds

The program is 5,429,760 bytes on Windows x64 and packs to about 1.5 to 2.1 MB,
depending on the packer. The packages carry no install script: npm picks the one
for the platform. Licences: MIT (ripgrep, also under the Unlicense, and the npm
package) and BSD (PCRE2, inside the program), in `build/ripgrep-licenses.txt`.
