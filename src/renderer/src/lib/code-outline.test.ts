import { describe, it, expect } from 'vitest';
import { codeOutline, symbolAt } from './code-outline';

/** what the breadcrumb says with the cursor on the line holding `marker` */
function at(source: string, language: string, marker: string): string | undefined {
  const line = source.split('\n').findIndex((l) => l.includes(marker)) + 1;
  expect(line, `no line holds ${marker}`).toBeGreaterThan(0);
  return symbolAt(codeOutline(source, language), line)?.name;
}

describe('C#', () => {
  const src = `using System;

namespace Pay;

public sealed class PayoutHandler : IHandler
{
    private readonly int max = Math.Max(1, 2); // field

    public PayoutHandler(Db db)
    {
        this.db = db; // ctor
    }

#if DEBUG
    // between
#endif

    public async Task<Result<int>> Payout(
        Request req,
        CancellationToken ct)
    {
        if (req.Ok) // body
        {
            return Compute(req); // nested
        }
#region x
        await Done(); // after
    }

    public int Total => items.Sum(i => i.Amount); // property
}

public record struct Money(decimal Amount); // money
`;
  it('names the innermost declaration around the cursor', () => {
    expect(at(src, 'csharp', 'using System')).toBeUndefined();
    expect(at(src, 'csharp', '// field')).toBe('PayoutHandler');
    expect(at(src, 'csharp', '// nested')).toBe('Payout');
    expect(at(src, 'csharp', '// after')).toBe('Payout');
    expect(at(src, 'csharp', 'CancellationToken ct')).toBe('Payout');
    expect(at(src, 'csharp', '// property')).toBe('PayoutHandler');
    expect(at(src, 'csharp', '// money')).toBe('Money');
  });
  it('a constructor is one too', () => {
    expect(at(src, 'csharp', '// ctor')).toBe('PayoutHandler');
    expect(codeOutline(src, 'csharp').filter((s) => s.name === 'PayoutHandler')).toHaveLength(2);
  });
});

it('Python: classes, methods, and a comment in column 0', () => {
  const src = `import db

class Payout:
    key: str

    def pay(
        self,
    ) -> None:
        a = 1
# a comment at the margin
        b = 2

async def seed(n):
    return n

print(seed)
`;
  expect(at(src, 'python', 'key: str')).toBe('Payout');
  expect(at(src, 'python', 'b = 2')).toBe('pay');
  expect(at(src, 'python', 'return n')).toBe('seed');
  expect(at(src, 'python', 'print(seed)')).toBeUndefined();
});

it('PowerShell: functions, in any case', () => {
  const src = 'param($x)\nFunction New-Pr {\n  git push\n}\nNew-Pr\n';
  expect(at(src, 'powershell', 'git push')).toBe('New-Pr');
  expect(symbolAt(codeOutline(src, 'powershell'), 5)).toBeUndefined();
});

it('TypeScript: functions, arrows, classes and methods, and not a control statement', () => {
  const src = `export const add = (a: number, b: number): number => {
  return a + b; // add
};
export default function App(): void {
  if (ready) {
    go(); // app
  }
}
class Store {
  private get size(): number {
    return 1; // size
  }
}
`;
  expect(at(src, 'typescript', '// add')).toBe('add');
  expect(at(src, 'typescript', '// app')).toBe('App');
  expect(at(src, 'typescript', '// size')).toBe('size');
});

it('Go, Rust and shell', () => {
  expect(at('func (s *Srv) Serve() {\n\tx()\n}\n', 'go', 'x()')).toBe('Serve');
  expect(at('pub async fn run() {\n    y();\n}\n', 'rust', 'y()')).toBe('run');
  expect(at('build() {\n  make\n}\n', 'shell', 'make')).toBe('build');
});

it('Markdown: the heading you are under, and not one inside a fence', () => {
  const src = '# Top\n\nintro\n\n## Part ##\n\n```sh\n# not a heading\n```\n\ntext\n\n# Next\n\nend\n';
  expect(at(src, 'markdown', 'intro')).toBe('Top');
  expect(at(src, 'markdown', 'text')).toBe('Part');
  expect(at(src, 'markdown', 'end')).toBe('Next');
});

it('Markdown: not in the front matter, and a longer fence holds a shorter one', () => {
  const names = (text: string): string[] => codeOutline(text, 'markdown').map((s) => s.name);
  expect(names('---\n# a comment\ntitle: x\n---\n# Real\n')).toEqual(['Real']);
  // a rule at the top with no second one is not front matter
  expect(names('---\n# Real\n')).toEqual(['Real']);
  expect(names('````\n```\n# inside\n```\n````\n# Real\n')).toEqual(['Real']);
  expect(codeOutline('# Real\n', 'mdx').map((s) => s.name)).toEqual(['Real']);
});

it('a language with no rule has no symbols', () => {
  expect(codeOutline('function a() {}\n', 'yaml')).toEqual([]);
});

it('CRLF counts lines the same', () => {
  expect(symbolAt(codeOutline('def a():\r\n  x\r\n', 'python'), 2)?.name).toBe('a');
});

it('a line made to defeat the patterns is passed over, not chewed on', () => {
  // minified code, and the longest line the rules do look at
  const started = performance.now();
  codeOutline(`public ${'a.b,'.repeat(200_000)}\n`, 'csharp');
  codeOutline(`${`public ${'a '.repeat(190)}\n`.repeat(2_000)}`, 'csharp');
  codeOutline(`${`const a = ${'('.repeat(380)}\n`.repeat(2_000)}`, 'typescript');
  // a heading with a run of spaces in it: 2.7 s before the length limit covered it
  codeOutline(`# a${' '.repeat(100_000)}b\n`, 'markdown');
  expect(performance.now() - started).toBeLessThan(2_000);
});
