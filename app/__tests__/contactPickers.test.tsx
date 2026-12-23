import React from 'react';
import { TextInput } from 'react-native';
import Contacts from 'react-native-contacts';
import ReactTestRenderer, { act, ReactTestInstance } from 'react-test-renderer';
import ContactPickerModal from '../src/components/ContactPickerModal';
import SplitModal from '../src/components/SplitModal';
import { requestContactsAccess } from '../src/services/permissions';

jest.mock('@op-engineering/op-sqlite', () => ({
  open: jest.fn(() => ({ execute: jest.fn() })),
}));

jest.mock('../src/db/schema', () => ({
  db: { execute: jest.fn(async () => ({ rows: [] })) },
}));

let mockContactsStatus = 'authorized';
jest.mock('react-native-contacts', () => ({
  getAllWithoutPhotos: jest.fn(async () => [{ recordID: 'c1', displayName: 'Priya Patel' }]),
  checkPermission: jest.fn(async () => mockContactsStatus),
}));

jest.mock('../src/services/permissions', () => ({
  requestContactsAccess: jest.fn(),
  hasContactsAccess: jest.fn(async () => false),
}));

const askForContacts = requestContactsAccess as jest.Mock;

const textOf = (node: ReactTestInstance): string =>
  node.children.map(child => (typeof child === 'string' ? child : textOf(child))).join('');

const hasText = (root: ReactTestInstance, text: string) =>
  root.findAll(node => (node.type as unknown) === 'Text' && textOf(node) === text).length > 0;

const press = async (root: ReactTestInstance, label: string) => {
  const matches = root.findAll(node => typeof node.props.onPress === 'function' && textOf(node) === label);
  expect(matches.length).toBeGreaterThan(0);
  await act(async () => {
    matches[matches.length - 1].props.onPress();
  });
};

const ACCESS_OFF = 'Contacts access is off, so there’s no one to pick from yet.';

let renderer: ReactTestRenderer.ReactTestRenderer | null = null;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  askForContacts.mockReset();
});

test('the split sheet offers to allow contacts when access was refused', async () => {
  askForContacts.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <SplitModal visible transactionId="txn_1" amount={349} onClose={jest.fn()} onSaved={jest.fn()} />
    );
  });
  const root = renderer!.root;
  expect(hasText(root, ACCESS_OFF)).toBe(true);

  await press(root, 'Allow contacts');
  expect(askForContacts).toHaveBeenCalledTimes(2);
  expect(hasText(root, 'Priya Patel')).toBe(true);
  expect(hasText(root, ACCESS_OFF)).toBe(false);
});

test('reopening the picker shows nothing from last time while it asks again', async () => {
  askForContacts.mockResolvedValueOnce(false);
  const picker = (visible: boolean) => (
    <ContactPickerModal visible={visible} title="Who paid you?" onCancel={jest.fn()} onSelect={jest.fn()} />
  );
  await act(async () => {
    renderer = ReactTestRenderer.create(picker(true));
  });
  const root = renderer!.root;
  expect(hasText(root, ACCESS_OFF)).toBe(true);

  await act(async () => renderer!.update(picker(false)));
  let answer: (granted: boolean) => void = () => {};
  askForContacts.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
  await act(async () => renderer!.update(picker(true)));
  expect(hasText(root, ACCESS_OFF)).toBe(false);

  await act(async () => answer(true));
  expect(hasText(root, 'Priya Patel')).toBe(true);
});

test('with Limited Access, the picker says how to share more contacts', async () => {
  const LIMITED = /only see the contacts you chose to share/;
  const hasMatch = (root: ReactTestInstance, re: RegExp) =>
    root.findAll(node => (node.type as unknown) === 'Text' && re.test(textOf(node))).length > 0;

  askForContacts.mockResolvedValue(true);
  mockContactsStatus = 'limited';
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <SplitModal visible transactionId="txn_1" amount={349} onClose={jest.fn()} onSaved={jest.fn()} />
    );
  });
  expect(hasText(renderer!.root, 'Priya Patel')).toBe(true);
  expect(hasMatch(renderer!.root, LIMITED)).toBe(true);
  expect(hasText(renderer!.root, 'Open Settings')).toBe(true);

  act(() => renderer!.unmount());
  mockContactsStatus = 'authorized';
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <SplitModal visible transactionId="txn_1" amount={349} onClose={jest.fn()} onSaved={jest.fn()} />
    );
  });
  expect(hasMatch(renderer!.root, LIMITED)).toBe(false);
});

describe('when the list comes back empty', () => {
  const read = Contacts.getAllWithoutPhotos as jest.Mock;
  const EMPTY = 'No contacts came through from this phone. If you have some in the Contacts app, import them again.';

  const open = async () => {
    await act(async () => {
      renderer = ReactTestRenderer.create(
        <SplitModal visible transactionId="txn_1" amount={349} onClose={jest.fn()} onSaved={jest.fn()} />
      );
    });
    return renderer!.root;
  };

  beforeEach(() => {
    mockContactsStatus = 'authorized';
    askForContacts.mockResolvedValue(true);
  });

  test('it offers to import them again, and shows them once they arrive', async () => {
    read.mockResolvedValueOnce([]);
    const root = await open();
    expect(hasText(root, EMPTY)).toBe(true);

    await press(root, 'Import contacts again');
    expect(askForContacts).toHaveBeenCalledTimes(2);
    expect(hasText(root, 'Priya Patel')).toBe(true);
    expect(hasText(root, EMPTY)).toBe(false);
  });

  test('a failed read says so and can be tried again', async () => {
    jest.spyOn(console, 'error').mockImplementationOnce(() => {});
    read.mockRejectedValueOnce(new Error('undefined'));
    const root = await open();
    expect(hasText(root, 'Your contacts couldn’t be read.')).toBe(true);

    await press(root, 'Import contacts again');
    expect(hasText(root, 'Priya Patel')).toBe(true);
  });

  test('with Limited Access and nobody shared, it points to Settings', async () => {
    mockContactsStatus = 'limited';
    read.mockResolvedValueOnce([]);
    const root = await open();
    expect(hasText(root, 'Open Settings')).toBe(true);
    expect(hasText(root, 'Import contacts again')).toBe(false);
  });

  test('a search nobody matches doesn’t claim there are no contacts', async () => {
    const root = await open();
    await act(async () => root.findAllByType(TextInput)[0].props.onChangeText('zzz'));
    expect(hasText(root, 'No contacts match “zzz”.')).toBe(true);
    expect(hasText(root, 'Import contacts again')).toBe(false);
  });
});

test('shows it’s loading until contacts are answered for', async () => {
  askForContacts.mockReturnValueOnce(new Promise(() => {}));
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <SplitModal visible transactionId="txn_1" amount={349} onClose={jest.fn()} onSaved={jest.fn()} />
    );
  });
  expect(renderer!.root.findAll(node => node.props.accessibilityLabel === 'Loading contacts').length).toBeGreaterThan(0);
  expect(hasText(renderer!.root, ACCESS_OFF)).toBe(false);
});
