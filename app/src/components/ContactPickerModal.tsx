import React from 'react';
import { contactName, useDeviceContacts } from '../services/deviceContacts';
import ContactList from './ContactList';
import { SheetPage } from './ui';

export interface PickedContact {
  id: string;
  name: string;
}

interface Props {
  visible: boolean;
  title: string;
  onCancel: () => void;
  onSelect: (contact: PickedContact) => void;
}

const ContactPickerModal = ({ visible, title, onCancel, onSelect }: Props) => {
  const source = useDeviceContacts(visible);

  return (
    <SheetPage visible={visible} title={title} note="Pick someone from your contacts." onClose={onCancel} closeLabel="Cancel">
      <ContactList source={source} onPress={c => onSelect({ id: c.recordID, name: contactName(c) })} />
    </SheetPage>
  );
};

export default ContactPickerModal;
