# TxnTrace

<img src="app/ios/TxnTrace/Images.xcassets/AppIcon.appiconset/AppIcon.png" width="96" alt="TxnTrace icon">

TxnTrace turns the SMS your bank already sends into a record of what you spend. It's for iPhone and Android, and for Indian banks: HDFC, ICICI, SBI, Axis, IndusInd, Yes Bank and IDFC First.

- **Home**: how the month is going and where the money went.
- **Review**: each new transaction, to keep, split with a friend or give a category.
- **Cards**: dues, statements and rewards.
- **Friends**: who owes whom, and payments received.

Messages are read on the phone. Nothing leaves it unless you sign in to the optional backup and sync. There are no ads and no analytics. The [privacy policy](https://txn.axiosiiitl.dev/privacy) has the details.

## What's here

| Folder | What it is |
| --- | --- |
| [app/](app/) | The React Native app. The bank message parsers are in [app/src/parsers/sms/](app/src/parsers/sms/). |
| [server/](server/README.md) | The FastAPI server behind backup and sync. |
| [docs/releases.md](docs/releases.md) | How releases are built and published. |

To run the app: `cd app && npm ci`, then `npm run android`, or `bundle exec pod install` in `app/ios` and `npm run ios`.

## Licence

The source is public under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). You can read, run, change and share it for any non-commercial purpose. Commercial use needs permission first: write to reach.oms2004@gmail.com.

Because it doesn't allow commercial use, this is a source-available licence, not an open source one. Parts from other projects keep their own licences, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

TxnTrace isn't affiliated with or endorsed by any bank.

## Help

Something not working, or a bank message read wrong? [Open an issue](https://github.com/MrImmortal09/txntrace/issues) or write to reach.oms2004@gmail.com. Please take names and account numbers out of any message you share.
