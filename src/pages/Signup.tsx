import { useState, useRef, useEffect } from 'react';
import { Navigate, Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Eye, EyeOff, Mail, Lock, User, Building2, GraduationCap, Briefcase, MapPin, Globe, ChevronRight, ChevronLeft, Check, Loader2, Shield, Camera, Upload, Linkedin, Github, Twitter } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { getCurrentUser } from 'aws-amplify/auth';
import logo from '@/assets/logo.png';
import { getAllColleges, College } from '@/lib/colleges';
import { getAllCloudClubs, CloudClub } from '@/lib/cloudClubs';
import { createUserProfile } from '@/lib/userProfile';
import { UnconfirmedAccountError, messageOf, nameOf } from '@/lib/authErrors';
import { useAuthLinks } from '@/hooks/useAuthLinks';
import { PASSWORD_HINT, isAcceptablePassword } from '@/lib/password';
import { safeRedirectPath, verifyMeetupHref } from '@/lib/redirect';
import { normalizeUrl } from '@/lib/utils';

type UserType = 'student' | 'professional';

interface OnboardingData {
  name: string;
  email: string;
  password: string;
  profilePhoto: string;
  userType: UserType | '';
  meetupEmail: string;
  // Student fields
  affiliationType: 'champ' | 'club' | 'other' | '';
  collegeName: string;
  collegeCity: string;
  isCollegeChamp: boolean;
  champCollegeId: string;
  isCloudClub: boolean;
  cloudClubId: string;
  // Professional fields
  designation: string;
  companyName: string;
  companyCity: string;
  country: string;
  // Social media (optional for all users)
  linkedIn: string;
  github: string;
  twitter: string;
}

const STEPS = [
  { id: 1, title: 'Account', description: 'Create your account' },
  { id: 2, title: 'Verify', description: 'Verify your email' },
  { id: 3, title: 'Profile', description: 'Tell us who you are' },
  { id: 4, title: 'Details', description: 'Everything here is optional. You can add it later from your profile.' },
];

export default function Signup() {
  const [currentStep, setCurrentStep] = useState(1);
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [otpValue, setOtpValue] = useState('');
  // The email and password the code was sent for, to tell if either changed.
  const [codeSentFor, setCodeSentFor] = useState<{ email: string; password: string } | null>(null);
  const [otpVerified, setOtpVerified] = useState(false);

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTo = safeRedirectPath(searchParams.get('redirect'));
  const prefillEmail = searchParams.get('email') || '';
  const { toast } = useToast();
  const { signUp, confirmSignUp, resendConfirmationCode, signIn, signOut, refreshUser, isAuthenticated, isLoading: authLoading } = useAuth();
  // Set once, because signing up signs the member in before the last step.
  const arrivedSignedIn = useRef<boolean | null>(null);
  if (!authLoading && arrivedSignedIn.current === null) arrivedSignedIn.current = isAuthenticated;
  const [userId, setUserId] = useState<string | null>(null);
  // This email already had a login from an earlier signup that stopped before
  // the email code: we confirm that login instead of creating a new one.
  const [resumingSignup, setResumingSignup] = useState(false);
  // A resumed signup signs in right after the code, so the last step must not sign in again.
  const [signedInEarly, setSignedInEarly] = useState(false);
  // This email already has an account and the password typed here doesn't match it.
  const [existingAccount, setExistingAccount] = useState(false);
  const links = useAuthLinks();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [colleges, setColleges] = useState<College[]>([]);
  const [cloudClubs, setCloudClubs] = useState<CloudClub[]>([]);

  useEffect(() => {
    const fetchCollegesAndClubs = async () => {
      try {
        const [collegesData, cloudClubsData] = await Promise.all([
          getAllColleges(),
          getAllCloudClubs()
        ]);
        setColleges(collegesData);
        setCloudClubs(cloudClubsData);
      } catch (error) {
        console.error('Failed to fetch data:', error);
      }
    };
    fetchCollegesAndClubs();
  }, []);

  const [formData, setFormData] = useState<OnboardingData>({
    name: '',
    email: prefillEmail,
    password: '',
    profilePhoto: '',
    userType: '',
    meetupEmail: '',
    affiliationType: '',
    collegeName: '',
    collegeCity: '',
    isCollegeChamp: false,
    champCollegeId: '',
    isCloudClub: false,
    cloudClubId: '',
    designation: '',
    companyName: '',
    companyCity: '',
    country: '',
    linkedIn: '',
    github: '',
    twitter: '',
  });


  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      toast({
        title: "File too large",
        description: "Please upload an image smaller than 5MB.",
        variant: "destructive",
      });
      return;
    }

    // Checked here, while another photo can still be chosen. It is kept as a
    // data URL and uploaded once the account exists.
    try {
      const { preparePhoto } = await import('@/lib/preparePhoto');
      const photo = await preparePhoto(file, { maxEdge: 512 });
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error('Failed to read the image file.'));
        reader.readAsDataURL(photo);
      });
      updateFormData('profilePhoto', dataUrl);
      toast({
        title: "Photo selected!",
        description: "Your photo will be uploaded after you complete signup.",
      });
    } catch (error) {
      toast({
        title: "Please choose another photo",
        description: messageOf(error, "This photo could not be used."),
        variant: "destructive",
      });
    } finally {
      input.value = ''; // so choosing the same file again is noticed
    }
  };

  const updateFormData = (field: keyof OnboardingData, value: string | boolean) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  // Creates the login, which emails the code, then moves to the code step.
  const handleSendOTP = async () => {
    if (!isAcceptablePassword(formData.password)) {
      toast({
        title: "Choose a stronger password",
        description: PASSWORD_HINT,
        variant: "destructive",
      });
      return;
    }

    // Came back to this step without changing anything: the code still works.
    if (codeSentFor?.email === formData.email && codeSentFor.password === formData.password) {
      setCurrentStep(2);
      return;
    }

    setExistingAccount(false);
    setResumingSignup(false);
    setOtpValue('');
    setIsLoading(true);
    try {
      const output = await signUp(formData.email, formData.password, formData.name);
      setUserId(output.userId);
      setCodeSentFor({ email: formData.email, password: formData.password });
      setCurrentStep(2);
      toast({
        title: "Verification code sent!",
        description: `We've sent a 6-digit code to ${formData.email}`,
      });
    } catch (error: any) {
      if (error.name === 'UsernameExistsException') {
        await handleExistingEmail();
      } else {
        toast({
          title: "Sign up failed",
          description: error.message || "Failed to create account. Please try again.",
          variant: "destructive",
        });
      }
    } finally {
      setIsLoading(false);
    }
  };

  // The email already has a login. Signing in with the password typed here
  // tells us which kind: an active account (just sign them in), an earlier
  // signup that never confirmed its email (send a fresh code and carry on from
  // here), or a different password (point them to sign in or reset it).
  const handleExistingEmail = async () => {
    try {
      await signIn(formData.email, formData.password);
      toast({
        title: "You already have an account",
        description: "We've signed you in.",
      });
      navigate(redirectTo ?? '/');
    } catch (error) {
      if (error instanceof UnconfirmedAccountError) {
        try {
          await resendConfirmationCode(formData.email);
        } catch (resendError) {
          toast({
            title: "Couldn't send a code",
            description: messageOf(resendError, "Please try again in a minute."),
            variant: "destructive",
          });
          return;
        }
        setResumingSignup(true);
        setCodeSentFor({ email: formData.email, password: formData.password });
        setCurrentStep(2);
        toast({
          title: "Welcome back",
          description: `You started signing up earlier. We've sent a new code to ${formData.email}.`,
        });
      } else if (nameOf(error) === 'NotAuthorizedException') {
        setExistingAccount(true);
        setCurrentStep(2);
      } else {
        toast({
          title: "Sign up failed",
          description: messageOf(error, "Please try again."),
          variant: "destructive",
        });
      }
    }
  };

  const handleVerifyOTP = async () => {
    if (otpValue.length !== 6) {
      toast({
        title: "Invalid code",
        description: "Please enter a valid 6-digit code.",
        variant: "destructive",
      });
      return;
    }

    setIsLoading(true);
    try {
      await confirmSignUp(formData.email, otpValue);
      if (resumingSignup) {
        // The login already existed, so signUp() never returned its user ID.
        // The password was accepted a moment ago, so this sign-in succeeds.
        try {
          await signIn(formData.email, formData.password, true);
          setUserId((await getCurrentUser()).userId);
          setSignedInEarly(true);
        } catch {
          toast({
            title: "Email confirmed",
            description: "Please sign in to finish setting up your account.",
          });
          navigate(links.login);
          return;
        }
      }
      setOtpVerified(true);
      toast({
        title: "Email verified!",
        description: "Your email has been successfully verified.",
      });
      // Auto-advance to next step (Profile)
      setTimeout(() => setCurrentStep(3), 500);
    } catch (error: any) {
      toast({
        title: "Verification failed",
        description: error.message || "Invalid verification code. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };



  const handleSubmit = async () => {
    if (!userId) {
      toast({
        title: "Error",
        description: "User ID not found. Please start over.",
        variant: "destructive",
      });
      return;
    }

    setIsLoading(true);
    try {
      // Sign in first: uploads and profile creation both need a signed-in
      // session (a resumed signup is already signed in from the email-code step)
      if (!signedInEarly) {
        await signIn(formData.email, formData.password, true);
        setSignedInEarly(true); // so a retry after a failed save doesn't sign in twice
      }

      // Upload profile photo to S3
      let avatarUrl = '';
      if (formData.profilePhoto && formData.profilePhoto.startsWith('data:')) {
        try {
          toast({
            title: "Uploading photo...",
            description: "Please wait while we upload your profile photo.",
          });

          // Convert base64 to File object
          const response = await fetch(formData.profilePhoto);
          const blob = await response.blob();
          const file = new File([blob], `profile-${userId}`, { type: blob.type });
          
          // Upload to S3 using presigned URL
          const { uploadFileToS3 } = await import('@/lib/s3Upload');
          avatarUrl = await uploadFileToS3(file, 'profile-photos');
          
          toast({
            title: "Photo uploaded!",
            description: "Your profile photo has been uploaded successfully.",
          });
        } catch (photoError: any) {
          console.error('Photo upload failed:', photoError);
          toast({
            title: "Photo upload failed",
            description: photoError.message || "You can upload your photo later from your profile page.",
            variant: "default",
          });
          // Continue without photo - user can upload later
        }
      }

      // Create user profile in DynamoDB
      try {
        // Wait for auth session
        await new Promise(resolve => setTimeout(resolve, 1000));

        await createUserProfile({
          userId,
          email: formData.email,
          name: formData.name,
          avatar: avatarUrl, // S3 public URL or empty string
          userType: formData.userType as 'student' | 'professional',

          collegeName: formData.collegeName || undefined,
          collegeCity: formData.collegeCity || undefined,
          // Only with a college or club chosen, since the details can be skipped.
          isCollegeChamp: !!formData.champCollegeId || undefined,
          champCollegeId: formData.champCollegeId || undefined,
          isCloudClub: !!formData.cloudClubId || undefined,
          cloudClubId: formData.cloudClubId || undefined,
          designation: formData.designation || undefined,
          companyName: formData.companyName || undefined,
          companyCity: formData.companyCity || undefined,
          country: formData.country || undefined,
          linkedIn: normalizeUrl(formData.linkedIn),
          github: normalizeUrl(formData.github),
          twitter: normalizeUrl(formData.twitter),
        });
        
        toast({
          title: "Profile created!",
          description: "Your profile has been created successfully.",
        });

        // Wait for DynamoDB eventual consistency
        await new Promise(resolve => setTimeout(resolve, 2000));
        
        // Refresh user data in auth context to include the avatar
        await refreshUser();
        
      } catch (profileError: any) {
        console.error('Profile creation failed:', profileError);
        toast({
          title: "Profile creation failed",
          description: profileError.message || "Failed to create profile. Please try again.",
          variant: "destructive",
        });
        setIsLoading(false);
        return;
      }

      toast({
        title: "Welcome to AWS User Group!",
        description: "Your account has been created successfully.",
      });

      // Back to the page that sent them here (a speaker invitation, say).
      // Otherwise to Meetup verification, which events and sprints need.
      navigate(redirectTo ?? verifyMeetupHref('/'));
    } catch (error: any) {
      console.error('Signup error:', error);
      const errorMessage = error.message || "Failed to create your account. Please try again.";
      toast({
        title: "Account creation failed",
        description: errorMessage,
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const canProceed = () => {
    switch (currentStep) {
      case 1:
        return !!(formData.name.trim() && formData.email.trim() && formData.password);
      case 3:
        return formData.userType !== '';
      default:
        return true;
    }
  };

  // The main button of each step, and the Enter key.
  const handleStepSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading || !canProceed()) return;
    if (currentStep === 1) handleSendOTP();
    else if (currentStep === 2) { if (codeSentFor && !existingAccount && !otpVerified) handleVerifyOTP(); }
    else if (currentStep === 3) setCurrentStep(4);
    else handleSubmit();
  };

  const prevStep = () => {
    if (currentStep > 1) {
      setCurrentStep(prev => prev - 1);
    }
  };

  const slideVariants = {
    enter: (direction: number) => ({
      x: direction > 0 ? 300 : -300,
      opacity: 0,
    }),
    center: {
      x: 0,
      opacity: 1,
    },
    exit: (direction: number) => ({
      x: direction < 0 ? 300 : -300,
      opacity: 0,
    }),
  };

  if (arrivedSignedIn.current) return <Navigate to={redirectTo ?? '/'} replace />;

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background via-muted/30 to-background p-4">
      <Card className="w-full max-w-lg glass-card overflow-hidden">
        <CardHeader className="text-center pb-4">
          <Link to="/" className="inline-flex justify-center mb-4">
            <img src={logo} alt="AWS User Group" className="h-14 w-auto" />
          </Link>
          <CardTitle className="text-2xl">Join AWS User Group</CardTitle>
          <CardDescription>
            {STEPS[currentStep - 1].description}
          </CardDescription>
          
          {/* Step Indicator */}
          <div className="flex items-center justify-center gap-2 mt-4">
            {STEPS.map((step, index) => (
              <div key={step.id} className="flex items-center">
                <div
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium transition-all ${
                    currentStep > step.id
                      ? 'bg-primary text-primary-foreground'
                      : currentStep === step.id
                      ? 'bg-primary text-primary-foreground ring-4 ring-primary/20'
                      : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {currentStep > step.id ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    step.id
                  )}
                </div>
                {index < STEPS.length - 1 && (
                  <div
                    className={`w-8 h-0.5 mx-1 transition-colors ${
                      currentStep > step.id ? 'bg-primary' : 'bg-muted'
                    }`}
                  />
                )}
              </div>
            ))}
          </div>
        </CardHeader>
        
        <CardContent className="px-6 pb-6">
          {/* Links without https:// are fixed on save, so step 4 skips the browser's URL check. */}
          <form onSubmit={handleStepSubmit} noValidate={currentStep === 4}>
          <AnimatePresence mode="wait" custom={currentStep}>
            <motion.div
              key={currentStep}
              custom={currentStep}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.3, ease: 'easeInOut' }}
            >
              {/* Step 1: Basic Info */}
              {currentStep === 1 && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="name">Full Name</Label>
                    <div className="relative">
                      <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        id="name"
                        type="text"
                        autoComplete="name"
                        required
                        placeholder="John Doe"
                        value={formData.name}
                        onChange={(e) => updateFormData('name', e.target.value)}
                        className="pl-10"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="email">Email</Label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        id="email"
                        type="email"
                        autoComplete="email"
                        required
                        placeholder="you@example.com"
                        value={formData.email}
                        onChange={(e) => updateFormData('email', e.target.value)}
                        className="pl-10"
                      />
                    </div>
                  </div>
                  
                  <div className="space-y-2">
                    <Label htmlFor="password">Password</Label>
                    <div className="relative">
                      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        id="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        aria-describedby="password-hint"
                        required
                        placeholder="••••••••"
                        value={formData.password}
                        onChange={(e) => updateFormData('password', e.target.value)}
                        className="pl-10 pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    <p id="password-hint" className="text-xs text-muted-foreground">
                      {PASSWORD_HINT}
                    </p>
                  </div>
                </div>
              )}

              {/* Step 2: Email Verification */}
              {currentStep === 2 && (
                <div className="space-y-6">
                  <div className="text-center">
                    <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-primary/10 mb-4">
                      <Shield className="h-8 w-8 text-primary" />
                    </div>
                    <p className="text-sm text-muted-foreground mb-4">
                      {existingAccount ? 'You entered ' : 'We sent a code to '}<span className="font-medium text-foreground">{formData.email}</span>
                    </p>
                  </div>

                  {existingAccount ? (
                    <div role="alert" className="space-y-3 p-4 rounded-lg border border-amber-500/30 bg-amber-500/10">
                      <p className="font-medium">This email already has an account</p>
                      <p className="text-sm text-muted-foreground">
                        The password you entered doesn't match it. Sign in with your original password, or reset it if you've forgotten it.
                      </p>
                      <div className="flex gap-2">
                        <Button asChild className="flex-1">
                          <Link to={links.login}>Sign in</Link>
                        </Button>
                        <Button asChild variant="outline" className="flex-1">
                          <Link to={links.forgotPassword}>Reset password</Link>
                        </Button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setExistingAccount(false);
                          setCurrentStep(1);
                        }}
                        className="w-full text-sm text-muted-foreground hover:text-primary"
                      >
                        Use a different email
                      </button>
                    </div>
                  ) : !otpVerified ? (
                    <div className="space-y-4">
                      {resumingSignup && (
                        <p className="text-sm text-muted-foreground text-center">
                          You started signing up with this email earlier. Enter the new code to pick up where you left off.
                        </p>
                      )}
                      <div className="flex flex-col items-center gap-4">
                        <Label htmlFor="signup-code">Enter the 6-digit code</Label>
                        <InputOTP
                          id="signup-code"
                          autoFocus
                          maxLength={6}
                          value={otpValue}
                          onChange={setOtpValue}
                        >
                          <InputOTPGroup>
                            <InputOTPSlot index={0} />
                            <InputOTPSlot index={1} />
                            <InputOTPSlot index={2} />
                            <InputOTPSlot index={3} />
                            <InputOTPSlot index={4} />
                            <InputOTPSlot index={5} />
                          </InputOTPGroup>
                        </InputOTP>
                      </div>
                      <Button 
                        type="submit"
                        className="w-full" 
                        disabled={isLoading || otpValue.length !== 6}
                      >
                        {isLoading ? (
                          <>
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            Verifying...
                          </>
                        ) : (
                          'Verify Code'
                        )}
                      </Button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await resendConfirmationCode(formData.email);
                            toast({
                              title: "Code resent!",
                              description: "A new verification code has been sent to your email.",
                            });
                          } catch (error: any) {
                            toast({
                              title: "Failed to resend",
                              description: error.message || "Please try again.",
                              variant: "destructive",
                            });
                          }
                        }}
                        className="w-full text-sm text-muted-foreground hover:text-primary"
                        disabled={isLoading}
                      >
                        Didn't receive the code? Resend
                      </button>
                    </div>
                  ) : (
                    <div className="text-center py-4">
                      <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-green-500/10 mb-4">
                        <Check className="h-8 w-8 text-green-500" />
                      </div>
                      <p className="text-green-600 font-medium">Email verified successfully!</p>
                    </div>
                  )}
                </div>
              )}



              {/* Step 3: Profile Photo & User Type Selection */}
              {currentStep === 3 && (
                <div className="space-y-6">
                  {/* Profile Photo Upload */}
                  <div className="space-y-3">
                    <p className="text-base font-medium">Profile photo <span className="text-sm font-normal text-muted-foreground">(optional)</span></p>
                    <div className="flex flex-col items-center gap-4">
                      <button
                        type="button"
                        aria-label={formData.profilePhoto ? 'Change profile photo' : 'Upload profile photo'}
                        className={`relative w-28 h-28 rounded-full border-2 border-dashed transition-all cursor-pointer overflow-hidden ${
                          formData.profilePhoto 
                            ? 'border-primary' 
                            : 'border-muted-foreground/30 hover:border-primary/50'
                        }`}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        {formData.profilePhoto ? (
                          <>
                            <img 
                              src={formData.profilePhoto} 
                              alt="Profile preview" 
                              className="w-full h-full object-cover"
                            />
                            <div className="absolute inset-0 bg-black/50 opacity-0 hover:opacity-100 transition-opacity flex items-center justify-center">
                              <Camera className="h-6 w-6 text-white" />
                            </div>
                          </>
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center text-muted-foreground">
                            <Upload className="h-8 w-8 mb-1" />
                            <span className="text-xs">Upload</span>
                          </div>
                        )}
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handlePhotoUpload}
                        className="hidden"
                      />
                      <p className="text-xs text-muted-foreground text-center">
                        Click to upload a profile photo (max 5MB)
                      </p>
                    </div>
                  </div>

                  {/* User Type Selection */}
                  <div className="space-y-3">
                    <Label className="text-base">I am a...</Label>
                    <RadioGroup
                      value={formData.userType}
                      onValueChange={(value) => updateFormData('userType', value)}
                      className="grid gap-4"
                    >
                      <Label
                        htmlFor="student"
                        className={`flex items-center gap-4 p-4 rounded-lg border-2 cursor-pointer transition-all ${
                          formData.userType === 'student'
                            ? 'border-primary bg-primary/5'
                            : 'border-muted hover:border-primary/50'
                        }`}
                      >
                        <RadioGroupItem value="student" id="student" />
                        <div className="flex items-center gap-3 flex-1">
                          <div className="p-2 rounded-lg bg-blue-500/10">
                            <GraduationCap className="h-6 w-6 text-blue-500" />
                          </div>
                          <div>
                            <p className="font-medium">Student</p>
                            <p className="text-sm text-muted-foreground">
                              Currently pursuing education
                            </p>
                          </div>
                        </div>
                      </Label>

                      <Label
                        htmlFor="professional"
                        className={`flex items-center gap-4 p-4 rounded-lg border-2 cursor-pointer transition-all ${
                          formData.userType === 'professional'
                            ? 'border-primary bg-primary/5'
                            : 'border-muted hover:border-primary/50'
                        }`}
                      >
                        <RadioGroupItem value="professional" id="professional" />
                        <div className="flex items-center gap-3 flex-1">
                          <div className="p-2 rounded-lg bg-purple-500/10">
                            <Briefcase className="h-6 w-6 text-purple-500" />
                          </div>
                          <div>
                            <p className="font-medium">Professional</p>
                            <p className="text-sm text-muted-foreground">
                              Working in the industry
                            </p>
                          </div>
                        </div>
                      </Label>
                    </RadioGroup>
                  </div>
                </div>
              )}

              {/* Step 4: Details based on user type */}
              {currentStep === 4 && (
                <div className="space-y-4">
                  {formData.userType === 'student' ? (
                    <>
                      {/* College Affiliation RadioGroup */}
                      <div className="space-y-3">
                        <Label className="text-base">College Affiliation</Label>
                        <RadioGroup
                          value={formData.affiliationType}
                          onValueChange={(value) => {
                            setFormData((prev) => ({
                              ...prev,
                              affiliationType: value as OnboardingData['affiliationType'],
                              isCollegeChamp: value === 'champ',
                              isCloudClub: value === 'club',
                              champCollegeId: value === 'champ' ? prev.champCollegeId : '',
                              cloudClubId: value === 'club' ? prev.cloudClubId : '',
                              collegeName: value === 'other' ? prev.collegeName : '',
                              collegeCity: value === 'other' ? prev.collegeCity : ''
                            }));
                          }}
                          className="grid gap-3"
                        >
                          <Label
                            htmlFor="affil-champ"
                            className={`flex items-center gap-3 p-3 rounded-lg border-2 cursor-pointer transition-all ${
                              formData.affiliationType === 'champ'
                                ? 'border-primary bg-primary/5'
                                : 'border-muted hover:border-primary/50'
                            }`}
                          >
                            <RadioGroupItem value="champ" id="affil-champ" />
                            <span className="font-medium">College Champs</span>
                          </Label>

                          <Label
                            htmlFor="affil-club"
                            className={`flex items-center gap-3 p-3 rounded-lg border-2 cursor-pointer transition-all ${
                              formData.affiliationType === 'club'
                                ? 'border-primary bg-primary/5'
                                : 'border-muted hover:border-primary/50'
                            }`}
                          >
                            <RadioGroupItem value="club" id="affil-club" />
                            <span className="font-medium">Cloud Club</span>
                          </Label>

                          <Label
                            htmlFor="affil-other"
                            className={`flex items-center gap-3 p-3 rounded-lg border-2 cursor-pointer transition-all ${
                              formData.affiliationType === 'other'
                                ? 'border-primary bg-primary/5'
                                : 'border-muted hover:border-primary/50'
                            }`}
                          >
                            <RadioGroupItem value="other" id="affil-other" />
                            <span className="font-medium">Other College</span>
                          </Label>
                        </RadioGroup>
                      </div>

                      {formData.affiliationType === 'champ' && (
                        <div className="space-y-2 mt-4">
                          <Label htmlFor="champCollege">Select Your College Champs College</Label>
                          <Select
                            value={formData.champCollegeId}
                            onValueChange={(value) => updateFormData('champCollegeId', value)}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Select your college" />
                            </SelectTrigger>
                            <SelectContent>
                              {colleges.map((college) => (
                                <SelectItem key={college.id} value={college.id}>
                                  {college.name} ({college.shortName})
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <p className="text-xs text-muted-foreground">
                            You'll be automatically added as a member of this college's Champs team.
                          </p>
                        </div>
                      )}

                      {formData.affiliationType === 'club' && (
                        <div className="space-y-2 mt-4">
                          <Label htmlFor="cloudClub">Select Your Cloud Club</Label>
                          <Select
                            value={formData.cloudClubId}
                            onValueChange={(value) => updateFormData('cloudClubId', value)}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Select your Cloud Club" />
                            </SelectTrigger>
                            <SelectContent>
                              {cloudClubs.map((club) => (
                                <SelectItem key={club.id} value={club.id}>
                                  {club.name} ({club.shortName})
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <p className="text-xs text-muted-foreground">
                            You'll be automatically added as a member of this Cloud Club.
                          </p>
                        </div>
                      )}

                      {formData.affiliationType === 'other' && (
                        <div className="space-y-4 mt-6">
                          <div className="space-y-2">
                            <Label htmlFor="collegeName">College Name</Label>
                            <div className="relative">
                              <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                              <Input
                                id="collegeName"
                                type="text"
                                placeholder="Enter your college name"
                                value={formData.collegeName}
                                onChange={(e) => updateFormData('collegeName', e.target.value)}
                                className="pl-10"
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="collegeCity">City</Label>
                            <div className="relative">
                              <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                              <Input
                                id="collegeCity"
                                type="text"
                                placeholder="Enter your city"
                                value={formData.collegeCity}
                                onChange={(e) => updateFormData('collegeCity', e.target.value)}
                                className="pl-10"
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="space-y-2">
                        <Label htmlFor="designation">Role/Designation</Label>
                        <div className="relative">
                          <Briefcase className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                          <Input
                            id="designation"
                            type="text"
                            placeholder="e.g., Software Engineer, Solutions Architect"
                            value={formData.designation}
                            onChange={(e) => updateFormData('designation', e.target.value)}
                            className="pl-10"
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="companyName">Company Name</Label>
                        <div className="relative">
                          <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                          <Input
                            id="companyName"
                            type="text"
                            placeholder="Enter your company name"
                            value={formData.companyName}
                            onChange={(e) => updateFormData('companyName', e.target.value)}
                            className="pl-10"
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="companyCity">City</Label>
                        <div className="relative">
                          <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                          <Input
                            id="companyCity"
                            type="text"
                            placeholder="Enter your city"
                            value={formData.companyCity}
                            onChange={(e) => updateFormData('companyCity', e.target.value)}
                            className="pl-10"
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="country">Country</Label>
                        <div className="relative">
                          <Globe className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                          <Input
                            id="country"
                            type="text"
                            placeholder="Enter your country"
                            value={formData.country}
                            onChange={(e) => updateFormData('country', e.target.value)}
                            className="pl-10"
                          />
                        </div>
                      </div>
                    </>
                  )}

                  {/* Social Media Links (Optional for all users) */}
                  <div className="pt-4 border-t space-y-4">
                    <Label className="text-base">Social Media Links (Optional)</Label>
                    <p className="text-xs text-muted-foreground mb-4">
                      Add your social media profiles to help others connect with you
                    </p>
                    
                    <div className="space-y-2">
                      <Label htmlFor="linkedIn">LinkedIn</Label>
                      <div className="relative">
                        <Linkedin className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <Input
                          id="linkedIn"
                          type="url"
                          placeholder="https://linkedin.com/in/yourprofile"
                          value={formData.linkedIn}
                          onChange={(e) => updateFormData('linkedIn', e.target.value)}
                          className="pl-10"
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="github">GitHub</Label>
                      <div className="relative">
                        <Github className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <Input
                          id="github"
                          type="url"
                          placeholder="https://github.com/yourusername"
                          value={formData.github}
                          onChange={(e) => updateFormData('github', e.target.value)}
                          className="pl-10"
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="twitter">X</Label>
                      <div className="relative">
                        <Twitter className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <Input
                          id="twitter"
                          type="url"
                          placeholder="https://x.com/yourusername"
                          value={formData.twitter}
                          onChange={(e) => updateFormData('twitter', e.target.value)}
                          className="pl-10"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>

          {/* Navigation. The code step has its own button. */}
          <div className="flex justify-between mt-6 pt-4 border-t">
            {/* No way back into the account steps once the email is confirmed. */}
            <Button
              type="button"
              variant="ghost"
              onClick={prevStep}
              disabled={currentStep === 1 || currentStep === 3 || (currentStep === 2 && otpVerified) || isLoading}
              className="gap-2"
            >
              <ChevronLeft className="h-4 w-4" />
              Back
            </Button>

            {currentStep !== 2 && (
              <Button type="submit" disabled={!canProceed() || isLoading} className="gap-2">
                {isLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {currentStep === 1 ? 'Sending code...' : 'Finishing...'}
                  </>
                ) : currentStep === 4 ? (
                  <>
                    Finish
                    <Check className="h-4 w-4" />
                  </>
                ) : (
                  <>
                    Continue
                    <ChevronRight className="h-4 w-4" />
                  </>
                )}
              </Button>
            )}
          </div>
          </form>

          <div className="mt-6 text-center text-sm">
            <span className="text-muted-foreground">Already have an account? </span>
            <Link to={links.login} className="text-primary hover:underline font-medium">
              Sign in
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
