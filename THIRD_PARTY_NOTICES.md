# Third-party notices

TxnTrace itself is under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). These parts come from other projects and stay under their own licences. npm, CocoaPods and Gradle dependencies carry theirs in their packages.

| What | Where | Licence |
| --- | --- | --- |
| [Newsreader](https://github.com/productiontype/Newsreader) | `app/src/assets/fonts` | [SIL OFL 1.1](app/src/assets/fonts/OFL-Newsreader.txt) |
| [Schibsted Grotesk](https://github.com/schibsted/schibsted-grotesk) | `app/src/assets/fonts` | [SIL OFL 1.1](app/src/assets/fonts/OFL-SchibstedGrotesk.txt) |
| [Lucide](https://lucide.dev) icons, Copyright (c) Lucide Icons and Contributors | `app/src/components/ui/iconPaths.ts` | ISC |
| [PennyWise AI](https://github.com/sarim2000/pennywiseai-tracker) message patterns, as of commit `82de3dab` | `app/src/parsers/sms/utils.ts` | MIT, below |

Bank names and logos belong to their banks. TxnTrace uses them only to show which bank a transaction is from, and isn't affiliated with or endorsed by any bank.

## PennyWise AI

PennyWise AI moved from MIT to AGPL-3.0 on 25 December 2025. TxnTrace uses only patterns that were already in the last MIT version. Don't port anything from later versions: the AGPL would then apply to TxnTrace.

```
MIT License

Copyright (c) 2025 PennyWise AI contributors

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
