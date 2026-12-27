import { Alert } from 'react-native';
import { CreditCard, setStatementPaid } from '../services/creditCards';
import { CardOverview, formatShortDate, toDateKey } from '../services/rewards/engine';
import { formatMoney } from '../utils/format';

/** Asks first, then clears what's left on the card's last statement. */
export const confirmPaid = (card: CreditCard, overview: CardOverview, onDone: () => void): void => {
  const statement = formatShortDate(overview.lastStatementDate);
  Alert.alert(
    `Is ${card.name}’s bill paid?`,
    `This clears the ${formatMoney(overview.toPay)} left on the ${statement} statement. You can undo it on the card’s page.`,
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Yes, it’s paid',
        onPress: async () => {
          try {
            await setStatementPaid(card.id, toDateKey(overview.lastStatementDate), true);
            onDone();
          } catch (error) {
            console.error('Failed to mark the bill as paid:', error);
            Alert.alert('That didn’t save', 'Please try again.');
          }
        },
      },
    ]
  );
};
