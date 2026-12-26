import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { useDoubt } from '../hooks/useDoubtForum';
import { doubtService } from '../services/doubtService';

vi.mock('../services/doubtService', () => ({
  doubtService: { getDoubt: vi.fn() },
}));

it('receives the updates that patch the cached doubt lists', async () => {
  doubtService.getDoubt.mockResolvedValue({ success: true, data: { id: 'doubt-1', aiHint: null } });
  const queryClient = new QueryClient();
  const wrapper = ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useDoubt('doubt-1'), { wrapper });
  await waitFor(() => expect(result.current.data).toEqual({ id: 'doubt-1', aiHint: null }));

  // What NotificationContext does on doubt:hint_ready
  act(() => {
    queryClient.setQueriesData({ queryKey: ['doubts'] }, (old) =>
      Array.isArray(old?.data) ? { ...old, data: old.data.map((d) => ({ ...d, aiHint: 'Try a heap.' })) } : old,
    );
  });
  await waitFor(() => expect(result.current.data.aiHint).toBe('Try a heap.'));
});
