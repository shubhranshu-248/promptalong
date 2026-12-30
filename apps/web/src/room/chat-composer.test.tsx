import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChatComposer, type ChatPerson } from './ChatView';

const people: ChatPerson[] = [
  { pid: 'a', name: 'Asha', slot: 1 },
  { pid: 'b', name: 'Ben', slot: 2 },
];

describe('chat composer mentions', () => {
  it('puts the caret after a picked name at once, so fast typing lands after it', () => {
    render(
      <ChatComposer
        people={people}
        me="a"
        replyTo={null}
        replyName=""
        inCall={false}
        onDictateBusy={() => undefined}
        onCancelReply={() => undefined}
        onSend={() => true}
      />,
    );
    const input = screen.getByTestId<HTMLTextAreaElement>('chat-input');
    input.focus();
    // the name is typed in the middle: text follows the caret
    fireEvent.change(input, { target: { value: 'Agenda @Be for Friday', selectionStart: 10 } });
    input.setSelectionRange(10, 10);
    fireEvent.select(input);
    expect(screen.getByTestId('mention-picker')).toHaveTextContent('Ben');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.value).toBe('Agenda @Ben  for Friday');
    // no frame has passed yet: the next letter must still go after the name
    expect(input.selectionStart).toBe(12);
    const at = input.selectionStart;
    fireEvent.change(input, {
      target: {
        value: `${input.value.slice(0, at)}c${input.value.slice(at)}`,
        selectionStart: at + 1,
      },
    });
    expect(input.value).toBe('Agenda @Ben c for Friday');
  });
});
