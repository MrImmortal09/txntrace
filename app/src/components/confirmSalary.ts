import { Alert } from 'react-native';
import { markAsSalary } from '../services/transactionKinds';
import { looksUnknown } from '../services/settlements';

/**
 * Asks first, because it isn't only about this payment: the payer's others are
 * marked too, and their later ones won't come to Review.
 */
export const confirmSalary = (
  txn: { id: string; merchant_raw: string | null },
  onDone: (ids: string[]) => void
): void => {
  const payer = looksUnknown(txn.merchant_raw) ? null : txn.merchant_raw!.trim();
  Alert.alert(
    payer ? `Is ${payer} paying your salary?` : 'Is this your salary?',
    payer
      ? 'All their payments go under Settings → Salary, and new ones skip Review.'
      : 'It goes under Settings → Salary. The message doesn’t say who paid, so the next one will come to Review again.',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Yes, it’s salary',
        onPress: async () => {
          try {
            onDone(await markAsSalary(txn));
          } catch (error) {
            console.error('Failed to mark as salary:', error);
            Alert.alert('That didn’t save', 'Please try again.');
          }
        },
      },
    ]
  );
};
