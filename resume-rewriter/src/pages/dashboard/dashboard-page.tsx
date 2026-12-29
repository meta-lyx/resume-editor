import { useState, useEffect, useLayoutEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/auth-context';
import { Button } from '@/components/ui/button';
import { ResumeComparison } from '@/components/ui/resume-comparison';
import { AnalysisGuide, AnalysisProgress, DraftReady, InitialATSReport } from '@/components/ui/initial-ats-report';
import { LoginModal } from '@/components/auth/login-modal';
import { AccountInfo } from '@/components/ui/account-info';
import { TemplateSelectorModal } from '@/components/ui/template-selector-modal';
import { Upload, FileText, Check, Sparkles, ArrowRight, CreditCard, Loader2, Zap, ChevronRight, X, Crown, Rocket, Star } from 'lucide-react';
import { useDropzone } from 'react-dropzone';
import { toast } from 'react-hot-toast';
import { extractResumeText } from '@/services/resume-service';
import { apiClient } from '@/lib/api-client';
import { saveResumeData, loadResumeData, clearResumeData } from '@/lib/resume-storage';
import {
  addResumeHistoryEntry,
  getResumeHistoryEntry,
  recordDownload,
  type ResumeHistoryEntry,
} from '@/lib/resume-history';
import { ResumeHistorySection } from '@/components/dashboard/resume-history-section';
import { pdf } from '@react-pdf/renderer';
import { preparePdfFonts } from '@/components/pdf/pdf-fonts';
import { ResumePDF, type ResumeData as PDFResumeData } from '@/components/pdf/resume-pdf-template';
import {
  ClassicExecutivePDF,
  ModernMinimalPDF,
  CreativeSidebarPDF,
  TechModernPDF,
} from '@/components/pdf/template-pdf-renderers';

// Helper to extract personal info from raw resume text as fallback
function extractPersonalInfoFromText(text: string): { name?: string; email?: string; phone?: string; location?: string; github?: string; linkedin?: string } {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const result: { name?: string; email?: string; phone?: string; location?: string; github?: string; linkedin?: string } = {};
  
  // Email pattern
  const emailMatch = text.match(/[\w.-]+@[\w.-]+\.\w+/);
  if (emailMatch) result.email = emailMatch[0];
  
  // Phone pattern (various formats)
  const phoneMatch = text.match(/(\+?\d{1,3}[-.\s]?)?\(?\d{2,4}\)?[-.\s]?\d{3,4}[-.\s]?\d{3,4}/);
  if (phoneMatch) result.phone = phoneMatch[0];
  
  // GitHub
  const githubMatch = text.match(/github\.com\/[\w-]+/i) || text.match(/GitHub/i);
  if (githubMatch) result.github = githubMatch[0].toLowerCase().includes('github.com') ? `https://${githubMatch[0]}` : undefined;
  
  // LinkedIn
  const linkedinMatch = text.match(/linkedin\.com\/in\/[\w-]+/i);
  if (linkedinMatch) result.linkedin = `https://${linkedinMatch[0]}`;
  
  // Name is usually the first substantial line (not a URL, email, or phone)
  for (const line of lines.slice(0, 5)) {
    // Skip if it's an email, phone, URL, or too short
    if (line.includes('@') || line.includes('github') || line.includes('linkedin') || line.length < 3) continue;
    // Skip if it looks like a phone number
    if (/^\+?\d[\d\s.-]+$/.test(line)) continue;
    // Skip if it looks like a location only (City, State pattern without a name)
    if (/^[A-Z][a-z]+,\s*[A-Z]{2}$/.test(line)) continue;
    // This could be the name
    if (!result.name && line.length > 2 && line.length < 60) {
      result.name = line;
      break;
    }
  }
  
  // Try to find location (City, State/Country pattern)
  const locationMatch = text.match(/([A-Z][a-z]+(?:\s[A-Z][a-z]+)*),\s*([A-Z][a-z]+|[A-Z]{2}|China|USA|UK)/);
  if (locationMatch) result.location = locationMatch[0];
  
  return result;
}

export function DashboardPage() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [extractedText, setExtractedText] = useState<string>('');
  const [resumeTitle, setResumeTitle] = useState<string>('');
  const [savedName, setSavedName] = useState('');
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [jobDescription, setJobDescription] = useState<string>('');
  const [resumeProcessed, setResumeProcessed] = useState(false);
  const [showInitialReport, setShowInitialReport] = useState(false);  // Show initial ATS report
  const [isAnalyzing, setIsAnalyzing] = useState(false);  // Show analyzing animation
  const [showOptimizedComparison, setShowOptimizedComparison] = useState(false);  // Show full comparison view
  const [customizedResume, setCustomizedResume] = useState<string>('');
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [paymentSuccess, setPaymentSuccess] = useState(false);
  const [purchasedPlan, setPurchasedPlan] = useState<string | null>(null);
  const [checkoutLoading, setCheckoutLoading] = useState<string | null>(null);
  const [hasSubscription, setHasSubscription] = useState(false);
  const [subscriptionInfo, setSubscriptionInfo] = useState<{
    planName?: string;
    remaining: number;
    monthlyLimit: number;
    usageCount: number;
  } | null>(null);
  const [hasPreviousWork, setHasPreviousWork] = useState(false); // Track if there's previous work to resume
  const [autoProcessQueued, setAutoProcessQueued] = useState(false); // Start AI processing automatically after onboarding handoff

  // AI processing results
  const [aiProcessingTime, setAiProcessingTime] = useState<number>(0);
  const [aiAtsScore, setAiAtsScore] = useState<number>(0);
  const [aiKeywordsMatched, setAiKeywordsMatched] = useState<string[]>([]);
  const [aiSuggestions, setAiSuggestions] = useState<string[]>([]);
    
  // Structured resume data from AI (for PDF generation)
  const [structuredResume, setStructuredResume] = useState<PDFResumeData | null>(null);
  
  // Template selector modal state
  const [showTemplateSelector, setShowTemplateSelector] = useState(false);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);

  // Tracks the active history entry id, when one was loaded into the workspace.
  // Used to record downloads against that entry without creating a duplicate.
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);

  const showPaymentModalSafely = () => {
    if (authLoading) return;
    if (!user) {
      setShowLoginModal(true);
      return;
    }
    setShowPaymentModal(true);
  };

  const handleSelectPlan = async (planId: string) => {
    if (authLoading) return;
    
    if (!user) {
      setShowLoginModal(true);
      setPurchasedPlan(planId);
      return;
    }

    setCheckoutLoading(planId);
    try {
      const { data, error } = await apiClient.createCheckoutSession(planId);
      if (error) {
        if (error.message?.includes('Unauthorized') || error.message?.includes('401') || error.code === '401') {
          setShowLoginModal(true);
          setPurchasedPlan(planId);
          setCheckoutLoading(null);
          return;
        }
        toast.error(error.message || 'Failed to create checkout session');
        setCheckoutLoading(null);
        return;
      }
      if (data?.checkoutUrl) {
        window.location.href = data.checkoutUrl;
      } else {
        toast.error('No checkout URL returned');
      }
    } catch (err: any) {
      if (err.message?.includes('Unauthorized') || err.message?.includes('401')) {
        setShowLoginModal(true);
        setPurchasedPlan(planId);
        return;
      }
      toast.error(err.message || 'Failed to start checkout');
    } finally {
      setCheckoutLoading(null);
    }
  };

  const loadPersistedData = (autoShowResults = false) => {
    try {
      const savedData = loadResumeData();
      if (savedData.extractedText || savedData.customizedResume) {
        const sanitize = (s: string) => s ? s.replace(/<\/?[^>]+(>|$)/g, '') : '';
        const looksLikeError = (s: string) => /cloudflare|utm_source=error_100x|worker threw exception/i.test(s);
        const sanitizedExtracted = sanitize(savedData.extractedText);
        const sanitizedCustomized = sanitize(savedData.customizedResume);
        
        // Check if there's previous work that was completed
        const hasCompletedWork = savedData.resumeProcessed && sanitizedCustomized && !looksLikeError(savedData.customizedResume);
        
        // Only load data into state if explicitly requested OR if we should auto-show results
        if (autoShowResults && hasCompletedWork) {
          setExtractedText(sanitizedExtracted);
          setResumeTitle(savedData.resumeTitle);
          setJobDescription(savedData.jobDescription);
          setCustomizedResume(sanitizedCustomized);
          setResumeProcessed(savedData.resumeProcessed);
          
          // Load AI processing metadata
          if (savedData.aiProcessingTime) setAiProcessingTime(savedData.aiProcessingTime);
          if (savedData.aiAtsScore) setAiAtsScore(savedData.aiAtsScore);
          if (savedData.aiKeywordsMatched) setAiKeywordsMatched(savedData.aiKeywordsMatched);
          if (savedData.aiSuggestions) setAiSuggestions(savedData.aiSuggestions);
          
          // Load structured resume for PDF generation
          if (savedData.structuredResume) {
            setStructuredResume(savedData.structuredResume);
          }
          
          setShowOptimizedComparison(true);
          setHasPreviousWork(false); // Clear the banner since we're showing the results
        } else if (hasCompletedWork) {
          // Just set the flag to show the banner, don't load data yet
          setHasPreviousWork(true);
        }
        
        return hasCompletedWork;
      }
      return false;
    } catch (error) {
      console.error('Error loading persisted data:', error);
      return false;
    }
  };

  const loadHistoryEntryIntoState = (entry: ResumeHistoryEntry, options: { duplicate?: boolean } = {}) => {
    const duplicate = options.duplicate === true;

    setExtractedText(entry.extractedText);
    setSavedName(entry.resumeFileName || '');
    setResumeTitle(entry.resumeTitle);
    setJobDescription(entry.jobDescription);
    setResumeFile(null);

    if (duplicate) {
      // Restore inputs only, let the user re-process with adjustments.
      setCustomizedResume('');
      setStructuredResume(null);
      setResumeProcessed(false);
      setShowOptimizedComparison(false);
      setShowInitialReport(false);
      setIsAnalyzing(false);
      setAiProcessingTime(0);
      setAiAtsScore(0);
      setAiKeywordsMatched([]);
      setAiSuggestions([]);
      setActiveHistoryId(null);

      clearResumeData();
      saveResumeData({
        extractedText: entry.extractedText,
        resumeTitle: entry.resumeTitle,
        jobDescription: entry.jobDescription,
        resumeFileName: entry.resumeFileName,
      });
    } else {
      setCustomizedResume(entry.customizedResume);
      setStructuredResume(entry.structuredResume ?? null);
      setResumeProcessed(true);
      setShowOptimizedComparison(true);
      setShowInitialReport(false);
      setIsAnalyzing(false);
      setAiProcessingTime(entry.aiProcessingTime ?? 0);
      setAiAtsScore(entry.aiAtsScore ?? 0);
      setAiKeywordsMatched(entry.aiKeywordsMatched ?? []);
      setAiSuggestions(entry.aiSuggestions ?? []);
      setActiveHistoryId(entry.id);

      clearResumeData();
      saveResumeData({
        extractedText: entry.extractedText,
        resumeTitle: entry.resumeTitle,
        jobDescription: entry.jobDescription,
        customizedResume: entry.customizedResume,
        structuredResume: entry.structuredResume,
        resumeProcessed: true,
        resumeFileName: entry.resumeFileName,
        aiProcessingTime: entry.aiProcessingTime,
        aiAtsScore: entry.aiAtsScore,
        aiKeywordsMatched: entry.aiKeywordsMatched,
        aiSuggestions: entry.aiSuggestions,
      });
    }

    setHasPreviousWork(false);
  };

  // Resolve the onboarding handoff before painting the upload form.
  useLayoutEffect(() => {
    const historyId = searchParams.get('historyId');
    if (historyId) {
      const entry = getResumeHistoryEntry(historyId);
      if (entry) {
        const mode = searchParams.get('mode');
        const action = searchParams.get('action');
        const duplicate = mode === 'duplicate';
        loadHistoryEntryIntoState(entry, { duplicate });
        if (!duplicate && action === 'download') {
          setTimeout(() => setShowTemplateSelector(true), 200);
        }
        const clearedParams = new URLSearchParams(searchParams);
        clearedParams.delete('historyId');
        clearedParams.delete('mode');
        clearedParams.delete('action');
        setSearchParams(clearedParams, { replace: true });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      toast.error('That history entry is no longer available');
      const clearedParams = new URLSearchParams(searchParams);
      clearedParams.delete('historyId');
      clearedParams.delete('mode');
      clearedParams.delete('action');
      setSearchParams(clearedParams, { replace: true });
    }

    const onboardingFile = sessionStorage.getItem('onboarding_resume_file');
    const onboardingJob = sessionStorage.getItem('onboarding_job_description');
    const onboardingText = sessionStorage.getItem('onboarding_resume_text');

    if (onboardingText && onboardingJob) {
      // Prioritize onboarding data - load it and show the upload form
      setSavedName(onboardingFile || '');
      setExtractedText(onboardingText);
      setJobDescription(onboardingJob);
      setResumeTitle(onboardingFile ? onboardingFile.replace(/\.[^/.]+$/, '') : '');
      
      const newData = {
        extractedText: onboardingText,
        jobDescription: onboardingJob,
        resumeTitle: onboardingFile ? onboardingFile.replace(/\.[^/.]+$/, '') : '',
        resumeFileName: onboardingFile || '',
      };
      
      saveResumeData(newData);
      
      // Clear storage
      sessionStorage.removeItem('onboarding_resume_file');
      sessionStorage.removeItem('onboarding_job_description');
      sessionStorage.removeItem('onboarding_resume_text');
      
      setHasPreviousWork(false); // New onboarding data, no previous work banner
      // The user already clicked "Customize My Resume" on the onboarding page,
      // so kick off AI processing without requiring a second click.
      setAutoProcessQueued(onboardingJob.trim().length >= 50 && !!onboardingFile);
    } else {
      // Check for previous work but don't auto-load it
      loadPersistedData(false);
    }
  }, []);

  useEffect(() => {
    async function checkSubscription() {
      if (!user) {
        setHasSubscription(false);
        setSubscriptionInfo(null);
        return;
      }

      // Don't load persisted data here - it's already loaded in the initial useEffect

      try {
        const { data, error } = await apiClient.getSubscriptionUsage();
        if (!error && data) {
          const hasCredits = data.hasSubscription && data.remaining > 0;
          setHasSubscription(hasCredits);
          setSubscriptionInfo({
            planName: data.planName,
            remaining: data.remaining,
            monthlyLimit: data.monthlyLimit,
            usageCount: data.usageCount,
          });
        } else {
          setSubscriptionInfo(null);
        }
      } catch (error) {
        console.error('Failed to check subscription:', error);
        setSubscriptionInfo(null);
      }
    }

    checkSubscription();
  }, [user]);

  useEffect(() => {
    const payment = searchParams.get('payment');
    const plan = searchParams.get('plan');
    
    if (payment === 'success' && plan) {
      setPaymentSuccess(true);
      setPurchasedPlan(plan);
      
      const savedData = loadResumeData();
      const dataLoaded = !!(savedData.extractedText || savedData.customizedResume);
      
      if (dataLoaded) {
        setExtractedText(savedData.extractedText);
        setResumeTitle(savedData.resumeTitle);
        setJobDescription(savedData.jobDescription);
        setCustomizedResume(savedData.customizedResume);
        setResumeProcessed(savedData.resumeProcessed);
      }
      
      const confirmAndDownload = async () => {
        if (!user) {
          toast.error('Please log in to complete your purchase');
          return;
        }
        
        try {
          const { data: confirmData, error: confirmError } = await apiClient.confirmPayment(plan);
          
          if (!confirmError && confirmData) {
            toast.success(`${confirmData.plan.name} plan activated! You have ${confirmData.plan.monthlyLimit} resume credits.`);
            setHasSubscription(true);
            setSubscriptionInfo({
              planName: confirmData.plan.name,
              remaining: confirmData.plan.monthlyLimit,
              monthlyLimit: confirmData.plan.monthlyLimit,
              usageCount: 0,
            });
          }
          
          const { data } = await apiClient.getSubscriptionUsage();
          if (data) {
            const hasCredits = data.hasSubscription && data.remaining > 0;
            setHasSubscription(hasCredits);
            setSubscriptionInfo({
              planName: data.planName,
              remaining: data.remaining,
              monthlyLimit: data.monthlyLimit,
              usageCount: data.usageCount,
            });
            
            if (hasCredits && savedData.customizedResume) {
              if (!customizedResume) {
                setCustomizedResume(savedData.customizedResume);
              }
              if (!resumeTitle && savedData.resumeTitle) {
                setResumeTitle(savedData.resumeTitle);
              }
              // Credits are consumed during AI processing, not download
              // Just download the already-processed resume
              setTimeout(() => {
                downloadResumeFile();
              }, 100);
            }
          }
        } catch (error) {
          console.error('Error confirming payment:', error);
        }
      };
      
      confirmAndDownload();
      
      setTimeout(() => {
        setSearchParams({});
      }, 2000);
    } else if (payment === 'cancelled') {
      toast.error('Payment was cancelled.');
      setSearchParams({});
    }
  }, [searchParams, setSearchParams, user]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: {
      'application/pdf': ['.pdf'],
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
      'image/png': ['.png'],
      'image/jpeg': ['.jpg', '.jpeg'],
      'image/webp': ['.webp'],
    },
    maxFiles: 1,
    disabled: loading,
    onDrop: async (acceptedFiles) => {
      if (acceptedFiles.length === 0) return;

      const file = acceptedFiles[0];
      setSavedName('');
      setResumeFile(file);
      const title = file.name.replace(/\.[^/.]+$/, '');
      setResumeTitle(title);
      setLoading(true);

      try {
        const result = await extractResumeText(file);
        const text = result.extractedText || result.text || '';

        if (text.trim().length < 30) {
          throw new Error(
            'We could not read any text from this file. If it is a scanned or image-based PDF, try exporting it again from your editor, or upload it as a PNG/JPG image instead.'
          );
        }

        setExtractedText(text);
        
        // Clear ALL old state when new resume is uploaded - force fresh evaluation
        setCustomizedResume('');
        setResumeProcessed(false);
        setStructuredResume(null);
        setShowInitialReport(false);
        setIsAnalyzing(false);
        setShowOptimizedComparison(false);
        setAiProcessingTime(0);
        setAiAtsScore(0);
        setAiKeywordsMatched([]);
        setAiSuggestions([]);
        setActiveHistoryId(null);
        
        // Clear active workflow state — resume history is preserved separately.
        clearResumeData();
        saveResumeData({
          extractedText: text,
          resumeTitle: title,
          resumeFileName: file.name,
        });
        
        toast.success('Resume uploaded and text extracted successfully');
      } catch (error: any) {
        setResumeFile(null);
        setResumeTitle('');
        toast.error(error.message || 'File upload failed');
        console.error('File upload error:', error);
      } finally {
        setLoading(false);
      }
    },
  });

  const canProcess = extractedText && jobDescription.trim().length >= 50;

  const handleProcessResume = async () => {
    if (authLoading) return;
    
    // Allow processing without login - AI preview is free
    // Users only need to pay when downloading

    if (!extractedText || !resumeTitle) {
      toast.error('Please upload resume file first');
      return;
    }

    if (jobDescription.trim().length < 50) {
      toast.error('Please provide a more detailed job description (at least 50 characters)');
      return;
    }

    // Start the analysis flow - show the initial report first
    window.scrollTo({ top: 0, behavior: 'instant' });
    setShowInitialReport(true);
    setIsAnalyzing(true);
    setShowOptimizedComparison(false);
    setLoading(true);
    
    try {
      const { data, error } = await apiClient.processResume(extractedText, jobDescription);
      
      if (error) {
        throw new Error(error.message || 'AI processing failed');
      }

      if (!data?.result?.customizedResume) {
        throw new Error('No result returned from AI service');
      }

      // Store the clean resume content (without the notes section)
      const cleanResume = data.result.customizedResume.split(/##\s*AI Optimization Notes/i)[0].trim();
      
      setCustomizedResume(cleanResume);
      setResumeProcessed(true);
      
      // Store AI processing metadata
      setAiProcessingTime(data.result.processingTime || 0);
      setAiAtsScore(data.result.atsScore || 0);
      setAiKeywordsMatched(data.result.keywordsMatched || []);
      setAiSuggestions(data.result.suggestions || []);
      
      // Store structured resume if available (for proper PDF generation)
      let pdfResumeData: PDFResumeData | null = null;
      if (data.result.structuredResume) {
        // Convert AI structured format to PDF format
        const sr = data.result.structuredResume;
        
        // Extract personal info from original text as fallback
        const fallbackInfo = extractPersonalInfoFromText(extractedText);
        
        // Use AI-extracted info, but fall back to original text extraction if AI missed it
        const personalInfo = {
          name: sr.personalInfo?.name && sr.personalInfo.name !== 'Your Name' ? sr.personalInfo.name : fallbackInfo.name || 'Resume',
          title: sr.personalInfo?.title,
          email: sr.personalInfo?.email || fallbackInfo.email,
          phone: sr.personalInfo?.phone || fallbackInfo.phone,
          location: sr.personalInfo?.location || fallbackInfo.location,
          linkedin: sr.personalInfo?.linkedin || fallbackInfo.linkedin,
          github: sr.personalInfo?.github || fallbackInfo.github,
          website: sr.personalInfo?.website,
        };
        
        console.log('Personal info - AI:', sr.personalInfo, 'Fallback:', fallbackInfo, 'Final:', personalInfo);
        
        pdfResumeData = {
          name: personalInfo.name,
          title: personalInfo.title,
          contact: {
            email: personalInfo.email,
            phone: personalInfo.phone,
            location: personalInfo.location,
            linkedin: personalInfo.linkedin,
            github: personalInfo.github,
            website: personalInfo.website,
          },
          summary: sr.summary || '',
          experience: (sr.experience || []).map((exp: any) => ({
            title: exp.title || '',
            company: exp.company || '',
            location: exp.location,
            startDate: exp.startDate || '',
            endDate: exp.endDate || '',
            bullets: exp.bullets || [],
          })),
          education: (sr.education || []).map((edu: any) => ({
            degree: edu.degree || '',
            school: edu.school || '',
            location: edu.location,
            graduationDate: edu.graduationDate || '',
            gpa: edu.gpa,
            highlights: edu.highlights,
          })),
          skills: (sr.skills || []).map((skill: any) => ({
            category: skill.category,
            items: skill.items || [],
          })),
          certifications: sr.certifications,
          projects: sr.projects,
        };
        setStructuredResume(pdfResumeData);
        console.log('Structured resume received:', {
          name: pdfResumeData.name,
          experienceCount: pdfResumeData.experience.length,
          totalBullets: pdfResumeData.experience.reduce((acc, e) => acc + e.bullets.length, 0),
        });
      }
      
      saveResumeData({
        customizedResume: cleanResume,
        structuredResume: pdfResumeData || undefined,
        resumeProcessed: true,
        aiProcessingTime: data.result.processingTime,
        aiAtsScore: data.result.atsScore,
        aiKeywordsMatched: data.result.keywordsMatched,
        aiSuggestions: data.result.suggestions,
      });

      // Record this customization in local resume history (auto-named from the JD).
      try {
        const savedFileName = loadResumeData().resumeFileName;
        const entry = addResumeHistoryEntry({
          resumeFileName: resumeFile?.name || savedFileName,
          resumeTitle,
          extractedText,
          jobDescription,
          customizedResume: cleanResume,
          structuredResume: pdfResumeData || undefined,
          aiAtsScore: data.result.atsScore,
          aiKeywordsMatched: data.result.keywordsMatched,
          aiSuggestions: data.result.suggestions,
          aiProcessingTime: data.result.processingTime,
        });
        setActiveHistoryId(entry.id);
      } catch (historyError) {
        console.error('Failed to save resume history entry:', historyError);
      }

      // Analysis complete - stop analyzing animation but keep showing report
      setIsAnalyzing(false);
      setHasPreviousWork(false); // Clear the "resume previous work" state since we just processed
      // The completed report shows the draft-ready message inline.
    } catch (error: any) {
      toast.error(error.message || 'Processing failed');
      console.error('Processing error:', error);
      // On error, reset the flow
      setShowInitialReport(false);
      setIsAnalyzing(false);
    } finally {
      setLoading(false);
    }
  };

  // Start processing automatically after the onboarding handoff, once the
  // extracted text and job description have been loaded into state.
  useEffect(() => {
    if (!autoProcessQueued) return;
    if (authLoading || loading) return;
    if (!extractedText || jobDescription.trim().length < 50) return;

    setAutoProcessQueued(false);
    handleProcessResume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoProcessQueued, authLoading, loading, extractedText, jobDescription]);

  // Handle "View My AI-Optimized Resume" button click
  const handleViewOptimized = () => {
    setShowOptimizedComparison(true);
    // Scroll to top of comparison section
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDownloadResume = async () => {
    console.log('handleDownloadResume called');
    if (authLoading) {
      console.log('Auth loading, returning');
      return;
    }
    
    if (!user) {
      console.log('No user, showing login modal');
      setShowLoginModal(true);
      return;
    }
    
    // Verify there's a processed resume to download
    if (!customizedResume && !loadResumeData().customizedResume) {
      toast.error('Please process your resume first');
      return;
    }

    // Check subscription before allowing download
    try {
      const { data: usageData, error: usageError } = await apiClient.getSubscriptionUsage();
      
      if (usageError) {
        toast.error('Failed to verify subscription');
        return;
      }
      
      if (!usageData?.hasSubscription) {
        console.log('No subscription, showing payment modal');
        showPaymentModalSafely();
        return;
      }
      
      if (usageData.remaining <= 0) {
        toast.error(`You've used all ${usageData.monthlyLimit} resume credits. Please upgrade to continue.`);
        showPaymentModalSafely();
        return;
      }
      
      // Show template selector modal instead of directly downloading
      setShowTemplateSelector(true);
    } catch (err) {
      console.error('Error checking subscription:', err);
      toast.error('Failed to verify subscription. Please try again.');
    }
  };

  // Handle template selection and download
  const handleTemplateSelect = async (templateId: string) => {
    setIsGeneratingPDF(true);
    
    try {
      // Consume credit when downloading
      const { data: consumeData, error: consumeError } = await apiClient.consumeCredit();
      if (consumeError) {
        // Check if it's a network/backend error
        const isNetworkError = consumeError.message?.includes('Unable to connect') || 
                               consumeError.message?.includes('Failed to fetch') ||
                               consumeError.message?.includes('Unexpected end of JSON') ||
                               consumeError.message?.includes('NetworkError');
        
        if (isNetworkError) {
          // Backend might not be running - proceed with download in dev mode
          console.warn('Backend unavailable, proceeding with download (dev mode)');
          toast.success('Generating resume...', { duration: 2000 });
        } else {
          // Check for trial-specific errors
          const requiresPurchase = consumeError.requiresPurchase || 
                                   consumeError.trialExpired || 
                                   consumeError.trialCreditsExhausted;
          
          if (requiresPurchase) {
            toast.error(
              consumeError.trialExpired 
                ? 'Your free trial has expired. Please purchase a plan to continue.' 
                : consumeError.trialCreditsExhausted
                  ? 'You have used all 3 trial credits. Please purchase a plan to continue.'
                  : consumeError.message || 'Please purchase a plan to continue.',
              { duration: 5000 }
            );
            // Optionally redirect to pricing
            setTimeout(() => {
              window.location.href = '/pricing';
            }, 2000);
          } else {
            toast.error(consumeError.message || 'Failed to use a credit');
          }
          setIsGeneratingPDF(false);
          return;
        }
      }
      
      // Update subscription info if we got data
      if (consumeData) {
        setHasSubscription(true);
        setSubscriptionInfo({
          planName: consumeData.planName,
          remaining: consumeData.remaining ?? 0,
          monthlyLimit: consumeData.monthlyLimit,
          usageCount: consumeData.usageCount,
        });
      }
      
      await downloadResumeFileWithTemplate(templateId);
      if (activeHistoryId) {
        recordDownload(activeHistoryId, templateId);
      }
      setShowTemplateSelector(false);
    } catch (err: any) {
      console.error('Error during template download:', err);
      const errorMessage = err?.message || 'Unknown error';
      
      // Check for JSON parsing errors (backend not running)
      if (errorMessage.includes('JSON') || errorMessage.includes('Unexpected')) {
        toast.error('Backend server not available. Please ensure the API server is running.');
      } else {
        toast.error('Failed to generate resume. Please try again.');
      }
    } finally {
      setIsGeneratingPDF(false);
    }
  };

  const parseMarkdownToPlainText = (markdown: string): string => {
    let text = markdown;
    // Remove HTML and error content
    text = text.replace(/<!DOCTYPE[^>]*>/gi, '');
    text = text.replace(/<!--[\s\S]*?-->/g, '');
    text = text.replace(/<\/?[^>]+(>|$)/g, '');
    text = text.replace(/^.*cdn-cgi\/styles\/cf\.errors\.css.*$/gmi, '');
    text = text.replace(/^.*Worker threw exception.*$/gmi, '');
    
    // Remove "Optimized Resume" or similar headers that AI might add
    // Handle with or without markdown headers, at start of document or as standalone line
    text = text.replace(/^#*\s*(AI[-\s]?)?(Optimized\s+)?Resume\s*\n*/gmi, '');
    text = text.replace(/\n#*\s*(AI[-\s]?)?(Optimized\s+)?Resume\s*\n/gmi, '\n');
    // Also remove if it's the first line with just "Optimized Resume"
    text = text.replace(/^Optimized Resume\s*\n+/i, '');
    text = text.replace(/^AI Optimized Resume\s*\n+/i, '');
    text = text.replace(/^AI-Optimized Resume\s*\n+/i, '');
    
    // Convert markdown headers to plain text
    text = text.replace(/^#{1,6}\s+(.+)$/gm, '$1');
    
    // Remove bold/italic formatting but keep the text
    text = text.replace(/\*\*(.+?)\*\*/g, '$1');
    text = text.replace(/__(.+?)__/g, '$1');
    text = text.replace(/\*(.+?)\*/g, '$1');
    text = text.replace(/_(.+?)_/g, '$1');
    text = text.replace(/`(.+?)`/g, '$1');
    
    // Convert markdown links to just the text
    text = text.replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1');
    
    // Remove horizontal rules
    text = text.replace(/^[-*]{3,}$/gm, '');
    
    // Normalize bullet points to • character
    text = text.replace(/^[\s]*[-*+]\s+/gm, '• ');
    
    // Keep numbered lists but remove the number formatting
    text = text.replace(/^\d+\.\s+/gm, '• ');
    
    // Remove code blocks
    text = text.replace(/```[\s\S]*?```/g, '');
    
    // Remove blockquotes
    text = text.replace(/^>\s+(.+)$/gm, '$1');
    
    // Reduce excessive newlines
    text = text.replace(/\n{3,}/g, '\n\n');
    
    return text.trim();
  };

  const downloadResumeFile = async () => {
    // Legacy function - now uses template selector
    setShowTemplateSelector(true);
  };

  // Download resume with a specific template
  const downloadResumeFileWithTemplate = async (templateId: string) => {
    let resumeTitleToUse = resumeTitle;
    let resumeDataForPDF: PDFResumeData | null = structuredResume;
    
    // Try to load from storage if not in state
    if (!resumeDataForPDF) {
      const savedData = loadResumeData();
      resumeDataForPDF = savedData.structuredResume || null;
      resumeTitleToUse = savedData.resumeTitle || resumeTitle;
    }
    
    // If we still don't have structured data, the AI didn't provide it
    if (!resumeDataForPDF) {
      toast.error('Resume data not available. Please process your resume again.');
      console.error('No structured resume data available');
      return;
    }

    const toastId = 'pdf-gen';
    
    try {
      console.log('=== PDF Generation Debug ===');
      console.log('Using template:', templateId);
      console.log('Using structured resume data:', {
        name: resumeDataForPDF.name,
        title: resumeDataForPDF.title,
        hasContact: Object.keys(resumeDataForPDF.contact || {}).length > 0,
        summaryLength: resumeDataForPDF.summary?.length || 0,
        experienceCount: resumeDataForPDF.experience?.length || 0,
        experienceBullets: resumeDataForPDF.experience?.map(e => ({ 
          title: e.title, 
          company: e.company, 
          bulletCount: e.bullets?.length || 0 
        })),
        educationCount: resumeDataForPDF.education?.length || 0,
        skillsCount: resumeDataForPDF.skills?.length || 0,
      });

      // Validate content
      const totalBullets = resumeDataForPDF.experience?.reduce((acc, e) => acc + (e.bullets?.length || 0), 0) || 0;
      console.log('Total experience bullets:', totalBullets);
      
      // Pick the smallest font that covers this resume: Inter for Latin text,
      // a trimmed Noto Sans SC for common Chinese, the full font only for rare characters.
      const fontChoice = await preparePdfFonts(resumeDataForPDF);

      // Generate professional PDF using react-pdf with selected template
      toast.loading(
        fontChoice === 'latin' ? 'Generating professional PDF...' : 'Generating PDF (loading Chinese font)...',
        { id: toastId },
      );
      
      // Create the PDF document element based on selected template
      let pdfDocument;
      switch (templateId) {
        case 'classic-executive':
          pdfDocument = <ClassicExecutivePDF data={resumeDataForPDF} showBranding={true} />;
          break;
        case 'modern-minimal':
          pdfDocument = <ModernMinimalPDF data={resumeDataForPDF} showBranding={true} />;
          break;
        case 'creative-sidebar':
          pdfDocument = <CreativeSidebarPDF data={resumeDataForPDF} showBranding={true} />;
          break;
        case 'tech-modern':
          pdfDocument = <TechModernPDF data={resumeDataForPDF} showBranding={true} />;
          break;
        default:
          // Fallback to the original template
          pdfDocument = <ResumePDF data={resumeDataForPDF} showBranding={true} />;
      }
        
      // Generate blob with timeout to prevent hanging
      const pdfBlob = await Promise.race([
        pdf(pdfDocument).toBlob(),
        new Promise<never>((_, reject) => 
          setTimeout(() => reject(new Error('PDF generation timed out')), fontChoice === 'cjk-full' ? 120000 : 60000)
        )
      ]);
      
      console.log('PDF blob generated, size:', pdfBlob.size);
      
      if (pdfBlob.size < 1000) {
        throw new Error('Generated PDF is too small, likely empty');
      }
      
      // Download the PDF with template name
      const templateName = templateId.replace(/-/g, '_');
      const url = URL.createObjectURL(pdfBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${resumeTitleToUse || 'resume'}_${templateName}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      
      toast.success('Professional resume downloaded!', { id: toastId });
    } catch (error) {
      console.error('Error generating PDF:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      toast.error(`PDF generation failed: ${errorMessage}. Downloading as text file.`, { id: toastId });
      
      // Fallback to text file with formatted content
      // Convert structured resume back to text for fallback
      let fallbackText = '';
      if (resumeDataForPDF) {
        const lines: string[] = [];
        lines.push(resumeDataForPDF.name);
        if (resumeDataForPDF.title) lines.push(resumeDataForPDF.title);
        if (resumeDataForPDF.contact.email) lines.push(resumeDataForPDF.contact.email);
        lines.push('');
        if (resumeDataForPDF.summary) {
          lines.push('PROFESSIONAL SUMMARY');
          lines.push(resumeDataForPDF.summary);
          lines.push('');
        }
        lines.push('EXPERIENCE');
        for (const exp of resumeDataForPDF.experience || []) {
          lines.push(`${exp.title} at ${exp.company}`);
          lines.push(`${exp.startDate} - ${exp.endDate}`);
          for (const bullet of exp.bullets || []) {
            lines.push(`• ${bullet}`);
          }
          lines.push('');
        }
        lines.push('EDUCATION');
        for (const edu of resumeDataForPDF.education || []) {
          lines.push(`${edu.degree} - ${edu.school}`);
          if (edu.graduationDate) lines.push(edu.graduationDate);
          lines.push('');
        }
        if (resumeDataForPDF.skills && resumeDataForPDF.skills.length > 0) {
          lines.push('SKILLS');
          for (const skillGroup of resumeDataForPDF.skills) {
            if (skillGroup.category) {
              lines.push(`${skillGroup.category}: ${skillGroup.items.join(', ')}`);
            } else {
              lines.push(skillGroup.items.join(', '));
            }
          }
        }
        fallbackText = lines.join('\n');
      } else {
        fallbackText = customizedResume || 'Resume content unavailable';
      }
      
      const blob = new Blob([fallbackText], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${resumeTitleToUse || 'resume'}_optimized.txt`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
  };

  const handleLoginSuccess = async () => {
    setShowLoginModal(false);
    
    if (purchasedPlan) {
      setTimeout(() => {
        handleSelectPlan(purchasedPlan);
      }, 100);
      return;
    }
    
    if (extractedText && jobDescription && !customizedResume) {
      setTimeout(() => {
        handleProcessResume();
      }, 100);
      return;
    }
    
    try {
      const { data, error } = await apiClient.getSubscriptionUsage();
      
      if (error) {
        showPaymentModalSafely();
        return;
      }
      
      if (data) {
        setSubscriptionInfo({
          planName: data.planName,
          remaining: data.remaining,
          monthlyLimit: data.monthlyLimit,
          usageCount: data.usageCount,
        });
        
        if (data.hasSubscription && data.remaining > 0) {
          setHasSubscription(true);
          toast.success(`Welcome back! You have ${data.remaining} resume credits remaining.`);
          if (customizedResume) {
            downloadResumeFile();
          }
        } else if (data.hasSubscription && data.remaining <= 0) {
          toast.error(`You've used all your resume credits. Please upgrade to continue.`);
          showPaymentModalSafely();
        } else {
          showPaymentModalSafely();
        }
      } else {
        showPaymentModalSafely();
      }
    } catch (error) {
      console.error('Error in post-login subscription check:', error);
      showPaymentModalSafely();
    }
  };

  const handleStartOver = () => {
    setSavedName('');
    setExtractedText('');
    setResumeTitle('');
    setResumeFile(null);
    setJobDescription('');
    setResumeProcessed(false);
    setCustomizedResume('');
    setStructuredResume(null);
    setShowInitialReport(false);
    setIsAnalyzing(false);
    setShowOptimizedComparison(false);
    setAiProcessingTime(0);
    setAiAtsScore(0);
    setAiKeywordsMatched([]);
    setAiSuggestions([]);
    setHasPreviousWork(false);
    setActiveHistoryId(null);
    clearResumeData();
  };
  
  // Resume previous work - load saved data and show comparison
  const handleResumePreviousWork = () => {
    const savedData = loadResumeData();
    const sanitize = (s: string) => s ? s.replace(/<\/?[^>]+(>|$)/g, '') : '';
    const looksLikeError = (s: string) => /cloudflare|utm_source=error_100x|worker threw exception/i.test(s);
    
    const sanitizedExtracted = sanitize(savedData.extractedText);
    const sanitizedCustomized = sanitize(savedData.customizedResume);
    
    // Load all the data into state
    setExtractedText(sanitizedExtracted);
    setResumeTitle(savedData.resumeTitle);
    setJobDescription(savedData.jobDescription);
    setCustomizedResume(sanitizedCustomized);
    setResumeProcessed(savedData.resumeProcessed);
    
    // Load AI processing metadata
    if (savedData.aiProcessingTime) setAiProcessingTime(savedData.aiProcessingTime);
    if (savedData.aiAtsScore) setAiAtsScore(savedData.aiAtsScore);
    if (savedData.aiKeywordsMatched) setAiKeywordsMatched(savedData.aiKeywordsMatched);
    if (savedData.aiSuggestions) setAiSuggestions(savedData.aiSuggestions);
    
    // Load structured resume for PDF generation
    if (savedData.structuredResume) {
      setStructuredResume(savedData.structuredResume);
    }
    
    // Show the comparison view
    setShowOptimizedComparison(true);
    setHasPreviousWork(false); // Hide the banner
  };

  const analyzing = isAnalyzing || autoProcessQueued;
  const reportMode = (showInitialReport || autoProcessQueued) && !showOptimizedComparison;
  const displayName = resumeFile?.name || savedName || resumeTitle;

  return (
    <div className={reportMode ? 'pp-analysis relative min-h-screen' : 'relative min-h-screen'}>
      {/* Background */}
      {!reportMode && <div className="absolute inset-0 grid-pattern opacity-20" />}
      
      <div className={reportMode ? "analysis-wrap" : "container mx-auto px-4 py-8 relative"}>
        {/* Payment Success Banner */}
        {paymentSuccess && (
          <div className="mb-6 glass-card p-4 border-green-500/30 animate-scale-in">
            <div className="flex items-center">
              <div className="w-10 h-10 rounded-xl bg-green-500/20 flex items-center justify-center mr-4">
                <CreditCard className="h-5 w-5 text-green-400" />
              </div>
              <div className="flex-1">
                <h3 className="font-display font-semibold text-green-400">Payment Successful!</h3>
                <p className="text-muted-foreground text-sm">
                  Your {purchasedPlan?.replace('-plan', '').replace('-', ' ')} plan is now active. 
                </p>
              </div>
              <button 
                onClick={() => setPaymentSuccess(false)}
                className="p-2 hover:bg-white/5 rounded-lg transition-colors"
              >
                <X className="h-4 w-4 text-muted-foreground" />
              </button>
            </div>
          </div>
        )}

        {reportMode ? (
          <div className="headwrap">
            <div className="crumb">
              <Link to="/" title="Upload a new resume">Dashboard</Link>
              <span className="slash">/</span>
              <span className="file"><FileText className="i" />{displayName}</span>
            </div>
            <h1>{analyzing ? 'Resume analysis' : 'Original resume analysis'}</h1>
          </div>
        ) : (
          <div className="mb-8">
            <h1 className="font-display text-2xl font-semibold mb-1">Dashboard</h1>
            <p className="text-muted-foreground text-sm">
              {user?.email ? `Welcome, ${user.email.split('@')[0]}` : 'Welcome'} — Upload your resume and customize it for your target job.
            </p>
          </div>
        )}

        <div className={reportMode ? "columns" : "grid grid-cols-1 lg:grid-cols-3 gap-8"}>
          <div className={reportMode ? "left" : "lg:col-span-2 space-y-6"}>
            <div className={reportMode ? "contents" : "glass-card p-6 md:p-8 animate-fade-in-up"}>
              {reportMode ? (
                analyzing ? <AnalysisProgress /> : (
                  <InitialATSReport originalContent={extractedText} jobDescription={jobDescription} />
                )
              ) : showOptimizedComparison && resumeProcessed ? (
                <div>
                  <div className="rounded-2xl bg-green-500/10 border border-green-500/20 p-6 mb-6">
                    <div className="flex items-start gap-4">
                      <div className="w-12 h-12 rounded-xl bg-green-500/20 flex items-center justify-center flex-shrink-0">
                        <Check className="h-6 w-6 text-green-400" />
                      </div>
                      <div>
                        <h3 className="font-display font-semibold text-green-400 mb-1">Your Customized Resume is Ready!</h3>
                        <p className="text-muted-foreground text-sm">
                          Your resume has been optimized for ATS compatibility. Compare the versions below.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Subscription Status Banner */}
                  {user && subscriptionInfo && (
                    <div className={`rounded-xl p-4 mb-6 flex items-center justify-between ${
                      hasSubscription 
                        ? 'bg-primary/10 border border-primary/20' 
                        : 'bg-amber-500/10 border border-amber-500/20'
                    }`}>
                      <div className="flex items-center gap-3">
                        <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                          hasSubscription ? 'bg-primary/20' : 'bg-amber-500/20'
                        }`}>
                          <CreditCard className={`h-5 w-5 ${hasSubscription ? 'text-primary' : 'text-amber-500'}`} />
                        </div>
                        <div>
                          <p className={`font-medium text-sm ${hasSubscription ? 'text-primary' : 'text-amber-500'}`}>
                            {subscriptionInfo.planName || 'Your Plan'}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {hasSubscription 
                              ? `${subscriptionInfo.remaining} of ${subscriptionInfo.monthlyLimit} credits remaining`
                              : subscriptionInfo.monthlyLimit > 0 
                                ? `All ${subscriptionInfo.monthlyLimit} credits used`
                                : 'No active plan'
                            }
                          </p>
                        </div>
                      </div>
                      {!hasSubscription && (
                        <Button 
                          size="sm" 
                          onClick={showPaymentModalSafely}
                        >
                          {subscriptionInfo.monthlyLimit > 0 ? 'Upgrade' : 'Get Started'}
                        </Button>
                      )}
                    </div>
                  )}

                  {/* Resume Comparison - Value Reveal & Side-by-Side */}
                  <ResumeComparison
                    originalContent={extractedText}
                    optimizedContent={customizedResume}
                    jobDescription={jobDescription}
                        isUnlocked={hasSubscription || paymentSuccess}
                        onUnlock={handleDownloadResume}
                    processingTime={aiProcessingTime}
                    atsScore={aiAtsScore}
                    keywordsMatched={aiKeywordsMatched}
                    suggestions={aiSuggestions}
                      />

                  {/* Action buttons */}
                  <div className="flex flex-col sm:flex-row gap-4 justify-center pt-6">
                    <Button
                      onClick={handleStartOver}
                      variant="outline"
                      size="lg"
                    >
                      Start New Customization
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Resume Previous Work Banner */}
                  {hasPreviousWork && !extractedText && (
                    <div className="mb-6 rounded-xl bg-primary/10 border border-primary/20 p-5">
                      <div className="flex items-start gap-4">
                        <div className="w-12 h-12 rounded-xl bg-primary/20 flex items-center justify-center flex-shrink-0">
                          <FileText className="h-6 w-6 text-primary" />
                        </div>
                        <div className="flex-1">
                          <h3 className="font-display font-semibold mb-1">Previous Work Found</h3>
                          <p className="text-muted-foreground text-sm mb-4">
                            You have a previously customized resume. Would you like to continue where you left off or start fresh?
                          </p>
                          <div className="flex gap-3">
                            <Button 
                              onClick={handleResumePreviousWork}
                              size="sm"
                            >
                              <ArrowRight className="h-4 w-4 mr-2" />
                              Resume Previous Work
                            </Button>
                            <Button 
                              onClick={handleStartOver}
                              variant="outline"
                              size="sm"
                            >
                              Start Fresh
                            </Button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                  
                  {/* Step 1: Upload Resume */}
                  <div className="mb-10">
                    <div className="flex items-center gap-4 mb-6">
                      <div className={`step-indicator ${extractedText ? 'completed' : ''}`}>
                        {extractedText ? <Check className="w-5 h-5" /> : '1'}
                      </div>
                      <div>
                        <h2 className="font-display text-xl font-semibold">Upload Your Resume</h2>
                        <p className="text-sm text-muted-foreground">PDF, Word, or image formats</p>
                      </div>
                    </div>

                    <div
                      {...getRootProps()}
                      className={`upload-zone p-10 text-center cursor-pointer ${
                        isDragActive ? 'active' : ''
                      } ${resumeFile ? 'border-green-500/50' : ''} ${loading ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                      <input {...getInputProps()} />
                      <div className={`w-14 h-14 mx-auto mb-4 rounded-xl flex items-center justify-center ${
                        resumeFile ? 'bg-green-500/10' : 'bg-primary/10'
                      }`}>
                        <Upload className={`h-7 w-7 ${resumeFile ? 'text-green-500' : 'text-primary'}`} />
                      </div>
                      
                      {resumeFile ? (
                        <div>
                          <p className="text-green-500 font-medium mb-2 flex items-center justify-center gap-2">
                            <Check className="w-4 h-4" />
                            Resume uploaded
                          </p>
                          <p className="text-muted-foreground text-sm">{resumeFile.name}</p>
                          <p className="text-muted-foreground/60 text-xs mt-2">Click or drag to replace</p>
                        </div>
                      ) : isDragActive ? (
                        <p className="text-primary font-medium">Drop your resume here...</p>
                      ) : (
                        <>
                          <p className="font-medium mb-2">Drag and drop your resume, or click to browse</p>
                          <p className="text-muted-foreground text-sm">Supports PDF, Word, PNG, JPG, WEBP</p>
                        </>
                      )}
                    </div>

                    {/* Show extracted text preview */}
                    {extractedText && (
                      <div className="mt-4">
                        <div className="flex justify-between items-center mb-2">
                          <label className="text-sm font-medium text-muted-foreground">
                            Extracted Content
                          </label>
                          <span className="font-mono text-xs text-primary">
                            {extractedText.length} chars
                          </span>
                        </div>
                        <div className="bg-muted/30 rounded-lg p-4 border border-border h-40 overflow-y-auto scrollbar-custom">
                          <pre className="whitespace-pre-wrap text-sm text-muted-foreground font-mono">{extractedText}</pre>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Step 2: Job Description */}
                  <div className="mb-10">
                    <div className="flex items-center gap-4 mb-6">
                      <div className={`step-indicator ${jobDescription.length >= 50 ? 'completed' : ''}`}>
                        {jobDescription.length >= 50 ? <Check className="w-5 h-5" /> : '2'}
                      </div>
                      <div>
                        <h2 className="font-display text-xl font-semibold">Paste Job Description</h2>
                        <p className="text-sm text-muted-foreground">The more detail, the better the match</p>
                      </div>
                    </div>

                    <div className="relative">
                    <textarea
                      value={jobDescription}
                      onChange={(e) => {
                        const newJD = e.target.value;
                        setJobDescription(newJD);
                        
                        // If resume was already processed and JD changes significantly, clear old results
                        if (resumeProcessed && newJD !== jobDescription) {
                          setResumeProcessed(false);
                          setCustomizedResume('');
                          setStructuredResume(null);
                          setShowInitialReport(false);
                          setShowOptimizedComparison(false);
                        }
                        
                        saveResumeData({ jobDescription: newJD });
                      }}
                        placeholder="Paste the full job description here. Include requirements, responsibilities, and qualifications."
                        className="w-full p-4 bg-muted/30 border border-border rounded-lg h-48 focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary/50 resize-none text-foreground placeholder:text-muted-foreground/60 transition-all"
                    />
                      <div className="absolute bottom-4 right-4 flex items-center gap-3">
                        <span className={`text-sm ${jobDescription.length >= 50 ? 'text-green-400' : 'text-muted-foreground'}`}>
                          {jobDescription.length} / 50 min
                        </span>
                      {jobDescription.length >= 50 && (
                          <span className="text-green-400 text-sm font-medium flex items-center gap-1">
                            <Check className="w-4 h-4" /> Ready
                          </span>
                      )}
                      </div>
                    </div>
                  </div>

                  {/* How It Works Info Box */}
                  <div className="rounded-xl bg-muted/50 border border-border p-5 mb-8">
                    <div className="flex items-start gap-4">
                      <div className="p-2 rounded-lg bg-primary/10 flex-shrink-0">
                        <Sparkles className="h-5 w-5 text-primary" />
                      </div>
                      <div>
                        <h3 className="font-medium text-sm mb-2">How Our AI Works</h3>
                        <ul className="grid sm:grid-cols-2 gap-1.5 text-sm text-muted-foreground">
                          <li className="flex items-center gap-2">
                            <ChevronRight className="w-3 h-3 text-primary flex-shrink-0" />
                            Extracts key requirements
                          </li>
                          <li className="flex items-center gap-2">
                            <ChevronRight className="w-3 h-3 text-primary flex-shrink-0" />
                            Highlights relevant experience
                          </li>
                          <li className="flex items-center gap-2">
                            <ChevronRight className="w-3 h-3 text-primary flex-shrink-0" />
                            Optimizes for ATS systems
                          </li>
                          <li className="flex items-center gap-2">
                            <ChevronRight className="w-3 h-3 text-primary flex-shrink-0" />
                            Rewrites with impact
                          </li>
                        </ul>
                      </div>
                    </div>
                  </div>

                  {/* Action Button */}
                  <div className="text-center">
                    <Button
                      onClick={handleProcessResume}
                      disabled={!canProcess || loading}
                      size="xl"
                      className="px-12 group"
                    >
                      {loading ? (
                        <>
                          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                          Processing...
                        </>
                      ) : (
                        <>
                          Customize My Resume
                          <ArrowRight className="ml-2 h-5 w-5 group-hover:translate-x-1 transition-transform" />
                        </>
                      )}
                    </Button>

                  {!canProcess && (
                      <p className="text-muted-foreground text-sm mt-4">
                      {!extractedText 
                        ? 'Upload your resume to continue' 
                          : `Add ${50 - jobDescription.length} more characters to job description`
                      }
                    </p>
                  )}
                  </div>
                </>
              )}
            </div>

            {/* Resume History — auto-saved local list, named from job description */}
            {!analyzing && <ResumeHistorySection
              variant="dashboard"
              limit={3}
              hideWhenEmpty
              className={reportMode ? "report-history" : "animate-fade-in-up"}
              onOpen={(entry) => {
                loadHistoryEntryIntoState(entry);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onDuplicate={(entry) => {
                loadHistoryEntryIntoState(entry, { duplicate: true });
                window.scrollTo({ top: 0, behavior: 'smooth' });
                toast.success('Loaded — adjust the job description and reprocess');
              }}
              onDownload={(entry) => {
                loadHistoryEntryIntoState(entry);
                window.scrollTo({ top: 0, behavior: 'smooth' });
                setTimeout(() => setShowTemplateSelector(true), 150);
              }}
            />}
          </div>

          {/* Sidebar */}
          <aside className={reportMode ? "analysis-sidebar" : "space-y-6"}>
            {reportMode ? (
              <>
                {!analyzing && resumeProcessed && <DraftReady onViewOptimized={handleViewOptimized} />}
                <AnalysisGuide />
              </>
            ) : (
              <>
                {/* Quick Start Guide */}
                <div className="glass-card p-6 animate-fade-in-up" style={{ animationDelay: '0.1s' }}>
                  <h2 className="font-display text-lg font-semibold mb-4">Quick Start</h2>

                  <ul className="space-y-4">
                    <li className="flex gap-3">
                      <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
                        extractedText ? 'bg-green-500/10' : 'bg-primary/10'
                      }`}>
                        <Upload className={`h-4 w-4 ${extractedText ? 'text-green-500' : 'text-primary'}`} />
                      </div>
                      <div>
                        <h3 className="font-medium text-sm">1. Upload Resume</h3>
                        <p className="text-muted-foreground text-xs">PDF, Word, or image</p>
                      </div>
                    </li>
                    <li className="flex gap-3">
                      <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
                        jobDescription.length >= 50 ? 'bg-green-500/10' : 'bg-primary/10'
                      }`}>
                        <FileText className={`h-4 w-4 ${jobDescription.length >= 50 ? 'text-green-500' : 'text-primary'}`} />
                      </div>
                      <div>
                        <h3 className="font-medium text-sm">2. Paste Job Description</h3>
                        <p className="text-muted-foreground text-xs">Target role details</p>
                      </div>
                    </li>
                    <li className="flex gap-3">
                      <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
                        resumeProcessed ? 'bg-green-500/10' : 'bg-primary/10'
                      }`}>
                        <Sparkles className={`h-4 w-4 ${resumeProcessed ? 'text-green-500' : 'text-primary'}`} />
                      </div>
                      <div>
                        <h3 className="font-medium text-sm">3. Get AI-Optimized Resume</h3>
                        <p className="text-muted-foreground text-xs">Tailored for the job</p>
                      </div>
                    </li>
                  </ul>
                </div>

                {/* Tips Box */}
                <div className="glass-card p-6 animate-fade-in-up" style={{ animationDelay: '0.2s' }}>
                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 p-4">
                    <h3 className="font-medium text-amber-400 mb-2 text-sm">💡 Pro Tip</h3>
                    <p className="text-muted-foreground text-xs leading-relaxed">
                      For best results, paste the complete job description including requirements, responsibilities, and qualifications.
                    </p>
                  </div>
                </div>

              </>
            )}

            {/* Account Info Component */}
            {user && (
              <div className="animate-fade-in-up" style={{ animationDelay: '0.3s' }}>
                <AccountInfo externalSubscription={subscriptionInfo} />
              </div>
            )}
          </aside>
        </div>
      </div>

      {/* Payment Modal */}
      {showPaymentModal && user && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-background border border-border rounded-2xl max-w-4xl w-full p-6 relative max-h-[90vh] overflow-y-auto shadow-xl">
            <button
              onClick={() => setShowPaymentModal(false)}
              className="absolute top-4 right-4 p-2 hover:bg-muted rounded-lg transition-colors"
            >
              <X className="h-5 w-5 text-muted-foreground" />
            </button>
            
            <div className="text-center mb-6">
              <h2 className="font-display text-2xl font-bold mb-2">Choose Your Plan</h2>
              <p className="text-muted-foreground text-sm">
              Select a plan to download your customized resume
            </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {/* Starter Plan */}
              <div className="border border-border rounded-xl p-5 bg-card">
                <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center mb-4">
                  <Rocket className="h-5 w-5 text-primary" />
                </div>
                <h3 className="font-semibold text-lg mb-2">Starter</h3>
                <div className="mb-4">
                  <span className="font-mono text-3xl font-bold">$9</span>
                  <span className="text-muted-foreground text-sm"> one-time</span>
                </div>
                <ul className="space-y-2 mb-5">
                  <li className="flex items-start gap-2 text-sm">
                    <Check className="h-4 w-4 text-green-500 mt-0.5 flex-shrink-0" />
                    <span className="text-muted-foreground">3 Custom Resumes</span>
                  </li>
                  <li className="flex items-start gap-2 text-sm">
                    <Check className="h-4 w-4 text-green-500 mt-0.5 flex-shrink-0" />
                    <span className="text-muted-foreground">ATS Optimization</span>
                  </li>
                  <li className="flex items-start gap-2 text-sm">
                    <Check className="h-4 w-4 text-green-500 mt-0.5 flex-shrink-0" />
                    <span className="text-muted-foreground">Email Support</span>
                  </li>
                </ul>
                <Button
                  className="w-full"
                  variant="outline"
                  onClick={() => handleSelectPlan('starter-plan')}
                  disabled={checkoutLoading !== null}
                >
                  {checkoutLoading === 'starter-plan' ? (
                    <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Processing...</>
                  ) : (
                    'Select Plan'
                  )}
                </Button>
              </div>

              {/* Professional Plan - Most Popular */}
              <div className="border border-primary/30 rounded-xl p-5 bg-card relative">
                <div className="absolute -top-3 left-1/2 transform -translate-x-1/2">
                  <span className="px-3 py-1 bg-primary text-primary-foreground text-xs font-medium rounded-full">
                  Most Popular
                  </span>
                </div>
                <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center mb-4">
                  <Star className="h-5 w-5 text-primary" />
                </div>
                <h3 className="font-semibold text-lg mb-2">Professional</h3>
                <div className="mb-4">
                  <span className="font-mono text-3xl font-bold text-primary">$19</span>
                  <span className="text-muted-foreground text-sm"> one-time</span>
                </div>
                <ul className="space-y-2 mb-5">
                  <li className="flex items-start gap-2 text-sm">
                    <Check className="h-4 w-4 text-green-500 mt-0.5 flex-shrink-0" />
                    <span className="text-muted-foreground">10 Custom Resumes</span>
                  </li>
                  <li className="flex items-start gap-2 text-sm">
                    <Check className="h-4 w-4 text-green-500 mt-0.5 flex-shrink-0" />
                    <span className="text-muted-foreground">Advanced ATS Optimization</span>
                  </li>
                  <li className="flex items-start gap-2 text-sm">
                    <Check className="h-4 w-4 text-green-500 mt-0.5 flex-shrink-0" />
                    <span className="text-muted-foreground">Priority Support</span>
                  </li>
                  <li className="flex items-start gap-2 text-sm">
                    <Check className="h-4 w-4 text-green-500 mt-0.5 flex-shrink-0" />
                    <span className="text-muted-foreground">LinkedIn Tips</span>
                  </li>
                </ul>
                <Button
                  className="w-full"
                  onClick={() => handleSelectPlan('professional-plan')}
                  disabled={checkoutLoading !== null}
                >
                  {checkoutLoading === 'professional-plan' ? (
                    <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Processing...</>
                  ) : (
                    'Select Plan'
                  )}
                </Button>
              </div>

              {/* Lifetime Plan */}
              <div className="border border-border rounded-xl p-5 bg-card">
                <div className="w-10 h-10 rounded-lg bg-muted flex items-center justify-center mb-4">
                  <Crown className="h-5 w-5 text-foreground" />
                </div>
                <h3 className="font-semibold text-lg mb-2">Lifetime</h3>
                <div className="mb-4">
                  <span className="font-mono text-3xl font-bold">$49</span>
                  <span className="text-muted-foreground text-sm"> one-time</span>
                </div>
                <ul className="space-y-2 mb-5">
                  <li className="flex items-start gap-2 text-sm">
                    <Check className="h-4 w-4 text-green-500 mt-0.5 flex-shrink-0" />
                    <span className="font-medium">Unlimited Resumes</span>
                  </li>
                  <li className="flex items-start gap-2 text-sm">
                    <Check className="h-4 w-4 text-green-500 mt-0.5 flex-shrink-0" />
                    <span className="text-muted-foreground">All Pro Features</span>
                  </li>
                  <li className="flex items-start gap-2 text-sm">
                    <Check className="h-4 w-4 text-green-500 mt-0.5 flex-shrink-0" />
                    <span className="text-muted-foreground">VIP Support</span>
                  </li>
                  <li className="flex items-start gap-2 text-sm">
                    <Check className="h-4 w-4 text-green-500 mt-0.5 flex-shrink-0" />
                    <span className="text-muted-foreground">Early Access</span>
                  </li>
                </ul>
                <Button
                  className="w-full"
                  variant="outline"
                  onClick={() => handleSelectPlan('lifetime-plan')}
                  disabled={checkoutLoading !== null}
                >
                  {checkoutLoading === 'lifetime-plan' ? (
                    <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Processing...</>
                  ) : (
                    'Select Plan'
                  )}
                </Button>
              </div>
            </div>

            <p className="text-center text-muted-foreground text-sm mt-8">
              🔒 Secure payment powered by Stripe
            </p>
          </div>
        </div>
      )}

      {/* Login Modal */}
      <LoginModal
        isOpen={showLoginModal}
        onClose={() => setShowLoginModal(false)}
        onSuccess={handleLoginSuccess}
      />

      {/* Template Selector Modal */}
      <TemplateSelectorModal
        isOpen={showTemplateSelector}
        onClose={() => setShowTemplateSelector(false)}
        onSelectTemplate={handleTemplateSelect}
        resumeData={structuredResume}
        isDownloading={isGeneratingPDF}
      />
    </div>
  );
}
