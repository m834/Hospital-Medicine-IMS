import * as React from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { DeleteLabOrderButton, RestoreLabOrderButton } from '../delete-lab-order-button';

const mockDelete = jest.fn();
const mockPost = jest.fn();
jest.mock('@/lib/api', () => ({
  __esModule: true,
  default: {
    delete: (...args: any[]) => mockDelete(...args),
    post: (...args: any[]) => mockPost(...args),
  },
  getErrorMessage: (error: any) => error?.message,
}));

const order = {
  id: 'order-1',
  orderNumber: 'LAB-20261007-0001',
  labTest: { testName: 'Complete Blood Count' },
  patient: { fullName: 'Ali Khan' },
};

function setUp(role = 'SUPER_ADMIN') {
  const onDeleted = jest.fn();
  render(<DeleteLabOrderButton order={order} user={{ role }} onDeleted={onDeleted} />);
  return { onDeleted };
}

const openDialog = () => fireEvent.click(screen.getByRole('button', { name: 'Delete LAB-20261007-0001' }));
const confirmButton = () => screen.getByRole('button', { name: /^delete$/i });

describe('DeleteLabOrderButton', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDelete.mockResolvedValue({ data: {} });
  });

  it('asks before deleting, naming the test and the patient', () => {
    setUp();
    openDialog();

    expect(screen.getByText('Delete this lab test?')).toBeInTheDocument();
    expect(screen.getByText(/LAB-20261007-0001 — Complete Blood Count for Ali Khan/)).toBeInTheDocument();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('deletes only once the super admin confirms', async () => {
    const { onDeleted } = setUp();
    openDialog();

    await act(async () => {
      fireEvent.click(confirmButton());
    });

    expect(mockDelete).toHaveBeenCalledWith('/lab-orders/order-1');
    expect(onDeleted).toHaveBeenCalledWith(order);
  });

  it('deletes nothing when cancelled', () => {
    setUp();
    openDialog();

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('shows the server refusal and keeps the dialog open', async () => {
    mockDelete.mockRejectedValue(new Error('Only a super admin can delete a lab test'));
    const { onDeleted } = setUp();
    openDialog();

    await act(async () => {
      fireEvent.click(confirmButton());
    });

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Only a super admin can delete a lab test'),
    );
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it.each(['HOSPITAL_ADMIN', 'MASTER_ADMIN', 'REGISTRATION_STAFF_MANAGER'])(
    'is not shown to %s',
    (role) => {
      setUp(role);
      expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
    },
  );
});

describe('RestoreLabOrderButton', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPost.mockResolvedValue({ data: {} });
  });

  const renderRestore = (role = 'SUPER_ADMIN') => {
    const onRestored = jest.fn();
    render(<RestoreLabOrderButton order={order} user={{ role }} onRestored={onRestored} />);
    return { onRestored };
  };

  it('asks first, then revives the order', async () => {
    const { onRestored } = renderRestore();
    fireEvent.click(screen.getByRole('button', { name: 'Revive LAB-20261007-0001' }));

    expect(screen.getByText('Revive this lab test?')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^revive$/i }));
    });

    expect(mockPost).toHaveBeenCalledWith('/lab-orders/order-1/restore');
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith(order));
  });

  it('shows the server refusal and keeps the dialog open', async () => {
    mockPost.mockRejectedValue(new Error('Lab test LAB-20261007-0001 is not deleted'));
    const { onRestored } = renderRestore();
    fireEvent.click(screen.getByRole('button', { name: 'Revive LAB-20261007-0001' }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^revive$/i }));
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('is not deleted');
    expect(onRestored).not.toHaveBeenCalled();
  });

  it.each(['HOSPITAL_ADMIN', 'LAB_TECHNICIAN', 'REGISTRATION_STAFF'])('is hidden from %s', (role) => {
    renderRestore(role);
    expect(screen.queryByRole('button', { name: /revive/i })).not.toBeInTheDocument();
  });
});
