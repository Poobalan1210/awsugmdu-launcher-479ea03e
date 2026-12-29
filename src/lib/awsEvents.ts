import { callApi } from './api';
import { AWSEvent, AWSEventSubmission } from '@/lib/types';

/** Every event, newest first. */
export async function getAWSEvents(): Promise<AWSEvent[]> {
  const data: AWSEvent[] = (await callApi('/aws-events', { method: 'GET' })) || [];
  return data.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

export async function createAWSEvent(data: { title: string; description: string; date: string; points: number }): Promise<AWSEvent> {
  return callApi('/aws-events', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function updateAWSEvent(id: string, data: Partial<Pick<AWSEvent, 'title' | 'description' | 'date' | 'points'>>): Promise<AWSEvent> {
  return callApi(`/aws-events/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

export async function deleteAWSEvent(id: string): Promise<void> {
  return callApi(`/aws-events/${id}`, {
    method: 'DELETE',
  });
}

export async function submitEventProof(eventId: string, data: { userId: string; userName: string; userAvatar?: string; linkedInUrl: string; photoUrl: string }): Promise<AWSEventSubmission> {
  return callApi(`/aws-events/${eventId}/submissions`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** The signed-in member's own proofs, newest first. */
export async function getMyEventSubmissions(): Promise<AWSEventSubmission[]> {
  return (await callApi('/aws-events/submissions/mine', { method: 'GET' })) || [];
}

/** Proofs waiting for a review, newest first. */
export async function getPendingEventSubmissions(): Promise<AWSEventSubmission[]> {
  const data: AWSEventSubmission[] = (await callApi('/aws-events/submissions/pending', { method: 'GET' })) || [];
  return data.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
}

export async function reviewEventSubmission(
  submissionId: string, 
  status: 'approved' | 'rejected', 
  reviewerName: string, 
  reviewerId: string
): Promise<AWSEventSubmission> {
  return callApi(`/aws-events/submissions/${submissionId}/review`, {
    method: 'POST',
    body: JSON.stringify({ status, reviewerName, reviewerId }),
  });
}
