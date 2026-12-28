import React, { useState, useMemo } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { isAxiosError } from 'axios';
import { useQuery, useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react';
import { apiService } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { COMPANY_QUERY_KEY } from '../hooks/useCompany';
import { usePermissions } from '../hooks/usePermissions';
import { ProjectStatusBadge } from '../components/ProjectStatusBadge';
import { formatDate, formatBytes } from '../utils/formatters';
import type { Document, UpdateProjectRequest, UploadDocumentRequest } from '../types';
import {
  ArrowLeftIcon,
  PencilIcon,
  TrashIcon,
  DocumentIcon,
  XMarkIcon,
  ArrowDownTrayIcon,
  ArrowUpTrayIcon,
  CalendarIcon,
  UserIcon,
  HashtagIcon,
  EyeIcon,
  ArrowTopRightOnSquareIcon,
  ChevronUpIcon,
  ChevronDownIcon,
  TagIcon,
} from '@heroicons/react/24/outline';

const schema = z.object({
  name: z.string().min(1, 'Name is required').max(200),
  description: z.string().max(2000).default(''),
  clientName: z.string().max(100).optional(),
  caseNumber: z.string().max(50).optional(),
  status: z.enum(['Intake', 'Active', 'Discovery', 'Negotiation', 'Hearing', 'OnHold', 'Settled', 'Closed', 'Archived']),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

type FormValues = z.infer<typeof schema>;

const uploadSchema = z.object({
  documentType: z.coerce.number().int(),
  description: z.string().max(500).optional().default(''),
});

type UploadFormValues = z.infer<typeof uploadSchema>;

const DOCUMENT_TYPES = [
  { value: 1, label: 'Contract' },
  { value: 2, label: 'Brief' },
  { value: 3, label: 'Motion' },
  { value: 4, label: 'Pleading' },
  { value: 5, label: 'Agreement' },
  { value: 6, label: 'Evidence' },
  { value: 7, label: 'Correspondence' },
  { value: 8, label: 'Research' },
  { value: 99, label: 'Other' },
];

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'image/jpeg',
  'image/png',
]);

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.txt', '.jpg', '.jpeg', '.png']);

const MAX_FILE_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB

export const ProjectDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { canEditProject, canDeleteProject, canUploadDocument, canDeleteDocument } = usePermissions();
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [docToDelete, setDocToDelete] = useState<Document | null>(null);
  const [downloadUrls, setDownloadUrls] = useState<string[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [docSortBy, setDocSortBy] = useState<'name' | 'type' | 'date' | 'size'>('date');
  const [docSortDir, setDocSortDir] = useState<'asc' | 'desc'>('desc');
  const [docTags, setDocTags] = useState<string[]>([]);
  const [tagInputValue, setTagInputValue] = useState('');
  const projectId = Number(id);

  const { data: project, isLoading: projectLoading } = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => apiService.getProject(projectId),
    enabled: !!projectId,
  });

  const { data: allDocuments = [], isLoading: docsLoading } = useQuery({
    queryKey: ['documents', projectId],
    queryFn: () => apiService.getProjectDocuments(projectId),
    enabled: !!projectId,
  });

  // Rows being deleted stay hidden, even if another action reloads the list meanwhile.
  const pendingDeleteIds = useMutationState({
    filters: { mutationKey: ['deleteDocument', projectId], status: 'pending' },
    select: (mutation) => (mutation.state.variables as Document).id,
  });
  const documents = useMemo(
    () => allDocuments.filter((d) => !pendingDeleteIds.includes(d.id)),
    [allDocuments, pendingDeleteIds],
  );

  const sortedDocs = useMemo(() => {
    const arr = [...documents];
    arr.sort((a, b) => {
      let cmp = 0;
      switch (docSortBy) {
        case 'name': cmp = a.fileName.localeCompare(b.fileName); break;
        case 'type': cmp = a.documentType.localeCompare(b.documentType); break;
        case 'date': cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(); break;
        case 'size': cmp = a.fileSizeBytes - b.fileSizeBytes; break;
      }
      return docSortDir === 'asc' ? cmp : -cmp;
    });
    return arr;
  }, [documents, docSortBy, docSortDir]);

  const updateMutation = useMutation({
    mutationFn: (data: UpdateProjectRequest) => apiService.updateProject(projectId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      showToast('Project updated', 'success');
      setEditOpen(false);
    },
    onError: () => showToast('Failed to update project', 'error'),
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiService.deleteProject(projectId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      showToast('Project deleted', 'success');
      navigate('/projects');
    },
    onError: () => showToast('Failed to delete project', 'error'),
  });

  // Adding or removing a document also changes the document counts and the storage bar.
  const refreshAfterDocumentChange = () => {
    for (const queryKey of [['documents', projectId], ['project', projectId], ['projects'], COMPANY_QUERY_KEY]) {
      queryClient.invalidateQueries({ queryKey });
    }
  };

  const deleteDocMutation = useMutation({
    mutationKey: ['deleteDocument', projectId],
    networkMode: 'always', // fail right away when offline; the default waits silently with the row hidden
    mutationFn: (doc: Document) => apiService.deleteDocument(doc.id),
    onSuccess: (_data, doc) => {
      queryClient.setQueryData<Document[]>(['documents', projectId], (docs) =>
        docs?.filter((d) => d.id !== doc.id));
      showToast(`"${doc.fileName}" deleted`, 'success');
    },
    onError: (_err, doc) => showToast(`Failed to delete "${doc.fileName}"`, 'error'),
    onSettled: refreshAfterDocumentChange,
  });

  const {
    register: registerUpload,
    handleSubmit: handleUploadSubmit,
    reset: resetUpload,
    formState: { errors: uploadErrors },
  } = useForm<UploadFormValues>({ resolver: zodResolver(uploadSchema) as Resolver<UploadFormValues> });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setFileError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const ext = file.name.substring(file.name.lastIndexOf('.')).toLowerCase();
    if (!ALLOWED_MIME_TYPES.has(file.type) && !ALLOWED_EXTENSIONS.has(ext)) {
      setFileError('Unsupported file type. Allowed: PDF, Word, Excel, plain text, or image files.');
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      setFileError('File must be 500 MB or smaller.');
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const openUploadModal = () => {
    setSelectedFile(null);
    setFileError(null);
    setDocTags([]);
    setTagInputValue('');
    setUploadProgress(0);
    resetUpload();
    setUploadOpen(true);
  };

  const handleUpload = async (values: UploadFormValues) => {
    if (!selectedFile) {
      setFileError('Please select a file.');
      return;
    }

    setIsUploading(true);
    setUploadProgress(0);
    try {
      // Step 1: Get SAS upload URL from backend
      const uploadRequest: UploadDocumentRequest = {
        projectId,
        fileName: selectedFile.name,
        fileSizeBytes: selectedFile.size,
        documentType: values.documentType,
        description: values.description || undefined,
        contentType: selectedFile.type || 'application/octet-stream',
        tags: docTags.length > 0 ? docTags : undefined,
      };
      const { documentId, uploadUrl } = await apiService.generateUploadUrl(uploadRequest);
      setUploadProgress(5);

      // Step 2: PUT directly to Azure Blob Storage via XHR for progress tracking
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', uploadUrl);
        xhr.setRequestHeader('x-ms-blob-type', 'BlockBlob');
        xhr.setRequestHeader('Content-Type', selectedFile.type || 'application/octet-stream');
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            // Map upload byte progress to 5–90% of the overall progress
            setUploadProgress(5 + Math.round((e.loaded / e.total) * 85));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve();
          } else {
            reject(new Error(`Upload to storage failed: ${xhr.status}`));
          }
        };
        xhr.onerror = () => reject(new Error('Network error during upload'));
        xhr.send(selectedFile);
      });
      setUploadProgress(90);

      // Step 3: Confirm upload with backend
      await apiService.confirmUpload(documentId);
      setUploadProgress(100);

      refreshAfterDocumentChange();
      showToast('Document uploaded successfully', 'success');
      setUploadOpen(false);
    } catch (err) {
      console.error('[Upload] Failed', err);
      const reason = isAxiosError<{ message?: string }>(err) && err.response?.status === 400 && err.response.data?.message;
      showToast(reason || 'Upload failed. Please try again.', 'error');
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
    }
  };

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema) as Resolver<FormValues> });

  const openEdit = () => {
    if (project) {
      reset({
        name: project.name,
        description: project.description,
        clientName: project.clientName ?? '',
        caseNumber: project.caseNumber ?? '',
        status: project.status as FormValues['status'],
        startDate: project.startDate?.slice(0, 10) ?? '',
        endDate: project.endDate?.slice(0, 10) ?? '',
      });
    }
    setEditOpen(true);
  };

  const handleDownload = async (docId: number) => {
    try {
      const url = await apiService.getDownloadUrl(docId, true);
      // The same link twice means a double-click within a second: one copy of the file is enough.
      setDownloadUrls((urls) => (urls.includes(url) ? urls : [...urls, url]));
    } catch {
      showToast('Failed to get download link', 'error');
    }
  };

  const handleView = async (docId: number) => {
    // Open the tab before awaiting: popup blockers can reject window.open after a delay.
    const tab = window.open('', '_blank');
    if (!tab) {
      showToast('Your browser blocked the new tab. Allow pop-ups to view documents.', 'error');
      return;
    }
    tab.opener = null;
    try {
      tab.location.href = await apiService.getDownloadUrl(docId);
    } catch {
      tab.close();
      showToast('Failed to get preview link', 'error');
    }
  };

  if (projectLoading) {
    return (
      <div className="p-8 max-w-5xl mx-auto space-y-4">
        <div className="h-8 w-48 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" />
        <div className="h-40 bg-gray-100 dark:bg-gray-700 rounded-xl animate-pulse" />
        <div className="h-64 bg-gray-100 dark:bg-gray-700 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (!project) {
    return (
      <div className="p-8 text-center">
        <p className="text-gray-500 dark:text-gray-400">Project not found.</p>
        <Link to="/projects" className="text-blue-600 hover:text-blue-700 text-sm mt-2 inline-block">
          ← Back to Projects
        </Link>
      </div>
    );
  }

  return (
    <div className="p-8 max-w-5xl mx-auto">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 mb-6">
        <Link to="/projects" className="hover:text-gray-700 dark:hover:text-gray-200 flex items-center gap-1">
          <ArrowLeftIcon className="w-3.5 h-3.5" /> Projects
        </Link>
        <span>/</span>
        <span className="text-gray-900 dark:text-white font-medium">{project.name}</span>
      </div>

      {/* Project header */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-6 mb-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-3 mb-2">
              <h1 className="text-xl font-bold text-gray-900 dark:text-white">{project.name}</h1>
              <ProjectStatusBadge status={project.status} />
            </div>
            {project.description && (
              <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">{project.description}</p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              {project.clientName && (
                <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
                  <UserIcon className="w-4 h-4 text-gray-400 dark:text-gray-500" />
                  <div>
                    <p className="text-xs text-gray-400 dark:text-gray-500">Client</p>
                    <p className="font-medium text-gray-900 dark:text-white">{project.clientName}</p>
                  </div>
                </div>
              )}
              {project.caseNumber && (
                <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
                  <HashtagIcon className="w-4 h-4 text-gray-400 dark:text-gray-500" />
                  <div>
                    <p className="text-xs text-gray-400 dark:text-gray-500">Case No.</p>
                    <p className="font-medium text-gray-900 dark:text-white">{project.caseNumber}</p>
                  </div>
                </div>
              )}
              {project.startDate && (
                <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
                  <CalendarIcon className="w-4 h-4 text-gray-400 dark:text-gray-500" />
                  <div>
                    <p className="text-xs text-gray-400 dark:text-gray-500">Start Date</p>
                    <p className="font-medium text-gray-900 dark:text-white">{formatDate(project.startDate)}</p>
                  </div>
                </div>
              )}
              {project.endDate && (
                <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
                  <CalendarIcon className="w-4 h-4 text-gray-400 dark:text-gray-500" />
                  <div>
                    <p className="text-xs text-gray-400 dark:text-gray-500">End Date</p>
                    <p className="font-medium text-gray-900 dark:text-white">{formatDate(project.endDate)}</p>
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            {canEditProject && (
              <button
                onClick={openEdit}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600"
              >
                <PencilIcon className="w-3.5 h-3.5" /> Edit
              </button>
            )}
            {canDeleteProject && (
              <button
                onClick={() => setDeleteOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-red-600 dark:text-red-400 bg-white dark:bg-gray-700 border border-red-200 dark:border-red-800 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20"
              >
                <TrashIcon className="w-3.5 h-3.5" /> Delete
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Documents section */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 dark:border-gray-700">
          <div>
            <h2 className="font-semibold text-gray-900 dark:text-white">Documents</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{documents.length} file{documents.length !== 1 ? 's' : ''}</p>
          </div>
          {/* Upload button */}
          {canUploadDocument && (
            <button
              onClick={openUploadModal}
              className="flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-white bg-blue-600 border border-blue-600 rounded-lg hover:bg-blue-700 transition-colors"
            >
              <ArrowUpTrayIcon className="w-4 h-4" />
              Upload Document
            </button>
          )}
        </div>

        {/* Sort controls */}
        {documents.length > 1 && (
          <div className="flex items-center gap-1.5 px-6 py-2.5 border-b border-gray-100 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60">
            <span className="text-xs text-gray-500 dark:text-gray-400 font-medium mr-1">Sort:</span>
            {(['name', 'type', 'date', 'size'] as const).map((field) => (
              <button
                key={field}
                onClick={() => {
                  if (docSortBy === field) {
                    setDocSortDir(d => d === 'asc' ? 'desc' : 'asc');
                  } else {
                    setDocSortBy(field);
                    setDocSortDir('asc');
                  }
                }}
                aria-pressed={docSortBy === field}
                className={`inline-flex items-center gap-0.5 px-2.5 py-1 text-xs rounded-md transition-colors ${
                  docSortBy === field
                    ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 font-medium'
                    : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700'
                }`}
              >
                {field === 'name' ? 'Name' : field === 'type' ? 'Type' : field === 'date' ? 'Date' : 'Size'}
                {docSortBy === field && (
                  docSortDir === 'asc'
                    ? <ChevronUpIcon className="w-3 h-3" />
                    : <ChevronDownIcon className="w-3 h-3" />
                )}
              </button>
            ))}
          </div>
        )}

        {docsLoading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-12 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" />
            ))}
          </div>
        ) : documents.length === 0 ? (
          <div className="py-16 text-center">
            <DocumentIcon className="w-10 h-10 text-gray-300 dark:text-gray-600 mx-auto mb-3" />
            <p className="text-sm font-medium text-gray-500 dark:text-gray-400">No documents yet</p>
            <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">Upload a document to get started</p>
          </div>
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
            {sortedDocs.map((doc) => (
              <li key={doc.id} className="flex items-start gap-4 px-6 py-4 hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                <div className="w-9 h-9 rounded-lg bg-gray-100 dark:bg-gray-700 flex items-center justify-center flex-shrink-0 mt-0.5">
                  <DocumentIcon className="w-5 h-5 text-gray-500 dark:text-gray-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{doc.fileName}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    {formatBytes(doc.fileSizeBytes)} &middot; v{doc.version} &middot; {doc.documentType} &middot; {doc.uploadedBy}
                  </p>
                  {doc.tags && doc.tags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 mt-1.5">
                      <TagIcon className="w-3 h-3 text-gray-400 dark:text-gray-500 flex-shrink-0" />
                      {doc.tags.map((tag) => (
                        <span key={tag} className="px-1.5 py-0.5 bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 text-xs rounded">
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <span className="text-xs text-gray-400 dark:text-gray-500 mr-2">{formatDate(doc.createdAt)}</span>
                  <button
                    onClick={() => handleView(doc.id)}
                    className="p-1.5 text-gray-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 rounded-lg transition-colors"
                    title="Open in new tab"
                  >
                    {doc.fileName.toLowerCase().endsWith('.pdf')
                      ? <EyeIcon className="w-4 h-4" />
                      : <ArrowTopRightOnSquareIcon className="w-4 h-4" />}
                  </button>
                  <button
                    onClick={() => handleDownload(doc.id)}
                    className="p-1.5 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30 rounded-lg transition-colors"
                    title="Download"
                  >
                    <ArrowDownTrayIcon className="w-4 h-4" />
                  </button>
                  {canDeleteDocument && (
                    <button
                      onClick={() => setDocToDelete(doc)}
                      className="p-1.5 text-gray-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg transition-colors"
                      title="Delete"
                    >
                      <TrashIcon className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Edit Modal */}
      <Dialog open={editOpen} onClose={() => setEditOpen(false)} className="relative z-50">
        <div className="fixed inset-0 bg-black/30" aria-hidden="true" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="bg-white dark:bg-gray-800 rounded-xl shadow-xl w-full max-w-lg flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 dark:border-gray-700 flex-shrink-0">
              <DialogTitle className="text-base font-semibold text-gray-900 dark:text-white">Edit Project</DialogTitle>
              <button onClick={() => setEditOpen(false)} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Project Name <span className="text-red-500">*</span></label>
                <input {...register('name')} className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500" />
                {errors.name && <p className="mt-1 text-xs text-red-500">{errors.name.message}</p>}
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Client Name</label>
                  <input {...register('clientName')} className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Case Number</label>
                  <input {...register('caseNumber')} className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Status</label>
                <select {...register('status')} className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500">
                  <option value="Intake">Intake</option>
                  <option value="Active">Active</option>
                  <option value="Discovery">Discovery</option>
                  <option value="Negotiation">Negotiation</option>
                  <option value="Hearing">Hearing / Tribunal</option>
                  <option value="OnHold">On Hold</option>
                  <option value="Settled">Settled</option>
                  <option value="Closed">Closed</option>
                  <option value="Archived">Archived</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Start Date</label>
                  <input type="date" {...register('startDate')} className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">End Date</label>
                  <input type="date" {...register('endDate')} className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Description</label>
                <textarea {...register('description')} rows={3} className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none" />
              </div>
            </div>
            <div className="flex justify-end gap-3 px-6 py-4 border-t border-gray-100 dark:border-gray-700 flex-shrink-0">
                <button type="button" onClick={() => setEditOpen(false)} className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600">
                  Cancel
                </button>
                <button type="button" onClick={handleSubmit((v) => updateMutation.mutate({ name: v.name, description: v.description, status: v.status, clientName: v.clientName || undefined, caseNumber: v.caseNumber || undefined, startDate: v.startDate || undefined, endDate: v.endDate || undefined }))} disabled={updateMutation.isPending} className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50">
                  {updateMutation.isPending ? 'Saving…' : 'Save Changes'}
                </button>
            </div>
          </DialogPanel>
        </div>
      </Dialog>

      {/* Delete Confirm Modal */}
      <Dialog open={deleteOpen} onClose={() => setDeleteOpen(false)} className="relative z-50">
        <div className="fixed inset-0 bg-black/30" aria-hidden="true" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="bg-white dark:bg-gray-800 rounded-xl shadow-xl w-full max-w-sm p-6">
            <DialogTitle className="text-base font-semibold text-gray-900 dark:text-white mb-2">Delete Project</DialogTitle>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-6">
              Are you sure you want to delete <strong>{project.name}</strong>? This will also delete all {project.documentCount} associated document{project.documentCount !== 1 ? 's' : ''}. This cannot be undone.
            </p>
            <div className="flex justify-end gap-3">
              <button onClick={() => setDeleteOpen(false)} className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600">
                Cancel
              </button>
              <button
                onClick={() => deleteMutation.mutate()}
                disabled={deleteMutation.isPending}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
              >
                {deleteMutation.isPending ? 'Deleting…' : 'Delete Project'}
              </button>
            </div>
          </DialogPanel>
        </div>
      </Dialog>

      {/* Upload Document Modal */}
      <Dialog open={uploadOpen} onClose={() => !isUploading && setUploadOpen(false)} className="relative z-50">
        <div className="fixed inset-0 bg-black/30" aria-hidden="true" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="bg-white dark:bg-gray-800 rounded-xl shadow-xl w-full max-w-md flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 dark:border-gray-700 flex-shrink-0">
              <DialogTitle className="text-base font-semibold text-gray-900 dark:text-white">Upload Document</DialogTitle>
              <button
                onClick={() => setUploadOpen(false)}
                disabled={isUploading}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 disabled:opacity-40"
                aria-label="Close"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleUploadSubmit(handleUpload)} noValidate className="flex flex-col min-h-0">
              <div className="p-6 space-y-4 overflow-y-auto">
                {/* File input */}
                <div>
                  <label htmlFor="upload-file" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    File <span className="text-red-500" aria-hidden="true">*</span>
                  </label>
                  <input
                    id="upload-file"
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.jpg,.jpeg,.png"
                    onChange={handleFileChange}
                    disabled={isUploading}
                    className="block w-full text-sm text-gray-500 dark:text-gray-400 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-gray-300 dark:file:border-gray-600 file:text-sm file:font-medium file:text-gray-700 dark:file:text-gray-300 file:bg-white dark:file:bg-gray-700 hover:file:bg-gray-50 dark:hover:file:bg-gray-600 cursor-pointer"
                    aria-describedby={fileError ? 'file-error' : undefined}
                  />
                  {fileError && (
                    <p id="file-error" role="alert" className="mt-1 text-xs text-red-500">{fileError}</p>
                  )}
                  {selectedFile && (
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                      {selectedFile.name} &mdash; {formatBytes(selectedFile.size)}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Maximum file size: 500 MB. Accepted: PDF, Word, Excel, plain text, images.</p>
                </div>

                {/* Document type */}
                <div>
                  <label htmlFor="upload-doc-type" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Document Type <span className="text-red-500" aria-hidden="true">*</span>
                  </label>
                  <select
                    id="upload-doc-type"
                    {...registerUpload('documentType')}
                    disabled={isUploading}
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                  >
                    {DOCUMENT_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                  {uploadErrors.documentType && (
                    <p role="alert" className="mt-1 text-xs text-red-500">{uploadErrors.documentType.message}</p>
                  )}
                </div>

                {/* Description */}
                <div>
                  <label htmlFor="upload-description" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Description
                  </label>
                  <textarea
                    id="upload-description"
                    {...registerUpload('description')}
                    rows={2}
                    disabled={isUploading}
                    placeholder="Optional description…"
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-500 dark:placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none disabled:opacity-50"
                  />
                  {uploadErrors.description && (
                    <p role="alert" className="mt-1 text-xs text-red-500">{uploadErrors.description.message}</p>
                  )}
                </div>

                {/* Tags */}
                <div>
                  <label htmlFor="upload-tags" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Tags <span className="text-xs text-gray-400 dark:text-gray-500 font-normal">(optional)</span>
                  </label>
                  {docTags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mb-2">
                      {docTags.map((tag) => (
                        <span key={tag} className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 text-xs rounded-full border border-blue-200 dark:border-blue-700">
                          {tag}
                          <button
                            type="button"
                            onClick={() => setDocTags(prev => prev.filter(t => t !== tag))}
                            className="text-blue-500 hover:text-blue-700 dark:hover:text-blue-200"
                            aria-label={`Remove tag ${tag}`}
                          >
                            <XMarkIcon className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <input
                    id="upload-tags"
                    type="text"
                    value={tagInputValue}
                    onChange={(e) => setTagInputValue(e.target.value.slice(0, 50))}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ',') && tagInputValue.trim()) {
                        e.preventDefault();
                        const newTag = tagInputValue.trim().toLowerCase()
                          .replace(/,/g, '')
                          .replace(/[<>"'&]/g, '')
                          .slice(0, 50);
                        if (newTag && !docTags.includes(newTag) && docTags.length < 10) {
                          setDocTags(prev => [...prev, newTag]);
                        }
                        setTagInputValue('');
                      } else if (e.key === 'Backspace' && !tagInputValue && docTags.length > 0) {
                        setDocTags(prev => prev.slice(0, -1));
                      }
                    }}
                    disabled={isUploading}
                    placeholder="Type a tag and press Enter…"
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-500 dark:placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                  />
                  <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Press Enter or comma to add a tag. Max 10 tags.</p>
                </div>
              </div>

              {/* Upload progress */}
              {isUploading && (
                <div className="px-6 pb-2 flex-shrink-0">
                  <div className="flex justify-between text-xs text-gray-500 dark:text-gray-400 mb-1">
                    <span>Uploading…</span>
                    <span>{uploadProgress}%</span>
                  </div>
                  <div className="h-1.5 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-500 rounded-full transition-all duration-200"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-3 px-6 py-4 border-t border-gray-100 dark:border-gray-700 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => setUploadOpen(false)}
                  disabled={isUploading}
                  className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUploading}
                  className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50"
                >
                  {isUploading ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" aria-hidden="true" />
                      Uploading…
                    </>
                  ) : (
                    <>
                      <ArrowUpTrayIcon className="w-4 h-4" aria-hidden="true" />
                      Upload
                    </>
                  )}
                </button>
              </div>
            </form>
          </DialogPanel>
        </div>
      </Dialog>

      {/* Each download gets its own hidden frame, so a storage error can't replace this page and
          a new download can't cancel an earlier one. A saved file never fires onLoad; only an error
          page does, so frames of saved files stay until the user leaves the page. */}
      {downloadUrls.map((url) => (
        <iframe
          key={url}
          hidden
          title="Document download"
          src={url}
          onLoad={() => {
            setDownloadUrls((urls) => urls.filter((u) => u !== url));
            showToast('Failed to download document', 'error');
          }}
        />
      ))}

      {/* Delete Document Confirm Modal */}
      <Dialog open={docToDelete !== null} onClose={() => setDocToDelete(null)} className="relative z-50">
        <div className="fixed inset-0 bg-black/30" aria-hidden="true" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="bg-white dark:bg-gray-800 rounded-xl shadow-xl w-full max-w-sm p-6">
            <DialogTitle className="text-base font-semibold text-gray-900 dark:text-white mb-2">Delete Document</DialogTitle>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-6 break-words">
              Are you sure you want to delete <strong>{docToDelete?.fileName}</strong>? This cannot be undone.
            </p>
            <div className="flex justify-end gap-3">
              <button onClick={() => setDocToDelete(null)} className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600">
                Cancel
              </button>
              <button
                onClick={() => {
                  if (docToDelete) deleteDocMutation.mutate(docToDelete);
                  setDocToDelete(null);
                }}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700"
              >
                Delete Document
              </button>
            </div>
          </DialogPanel>
        </div>
      </Dialog>
    </div>
  );
};
