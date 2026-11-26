'use client';

import { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  FormDescription,
} from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ArrowLeft, Loader2, UserPlus, CheckCircle, AlertTriangle, Printer, Save } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/auth.store';
import { useHospitalStore } from '@/stores/hospital.store';
import api from '@/lib/api';
import { printPatientReceipt } from '@/lib/print-receipt';
import { formatMRN } from '@/lib/mrn';
import { patientSchema, type PatientFormData } from '@/lib/patient-registration-schema';
import { DateInput } from '@/components/ui/date-input';
import { karachiToday } from '@/lib/karachi-date';


const formatCnic = (value: string) => {
  const digits = value.replace(/\D/g, '').slice(0, 13);
  const part1 = digits.slice(0, 5);
  const part2 = digits.slice(5, 12);
  const part3 = digits.slice(12, 13);
  if (digits.length <= 5) return part1;
  if (digits.length <= 12) return `${part1}-${part2}`;
  return `${part1}-${part2}-${part3}`;
};

// Keep age to at most 3 digits
const formatAge = (value: string) => value.replace(/\D/g, '').slice(0, 3);

interface Doctor {
  id: string;
  fullName: string;
  email: string;
  departmentId?: string;
}

interface Department {
  id: string;
  name: string;
  code: string;
  consultationFee?: number;
}

interface Clinic {
  id: string;
  name?: string;
  opdFee: number;
  availableDays?: string | string[];
  availableTime?: string;
  doctor: {
    id: string;
    fullName: string;
  };
  department?: {
    id: string;
    name: string;
  };
}

interface Room {
  id: string;
  roomNumber: string;
  roomType: string;
  capacity: number;
  availableBeds?: number;
}

interface Bed {
  id: string;
  bedNumber: string;
  status: string;
  dailyRate?: number;
  room?: {
    roomNumber: string;
    dailyRate?: number;
  };
}

const ROOM_TYPES = [
  { value: 'PRIVATE', label: 'Private' },
  { value: 'SEMI_PRIVATE', label: 'Semi-Private' },
  { value: 'GENERAL', label: 'General' },
  { value: 'ICU', label: 'ICU' },
  { value: 'NICU', label: 'NICU' },
  { value: 'PICU', label: 'PICU' },
  { value: 'CCU', label: 'CCU' },
  { value: 'HDU', label: 'HDU' },
  { value: 'ISOLATION', label: 'Isolation' },
  { value: 'EMERGENCY', label: 'Emergency' },
];

/**
 * Roles allowed to register a patient on a past date — a registration written
 * on paper earlier and entered now. Mirrors BACKDATE_ROLES in
 * common/utils/backdate.util.ts, which enforces it; this copy only decides
 * whether to offer the field. Every use is written to the audit log.
 */
const BACKDATE_ROLES = ['MASTER_ADMIN', 'SUPER_ADMIN', 'HOSPITAL_ADMIN', 'REGISTRATION_STAFF_MANAGER'];

export default function RegisterPatientPage() {
  const [submitting, setSubmitting] = useState(false);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [loadingDoctors, setLoadingDoctors] = useState(false);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loadingDepartments, setLoadingDepartments] = useState(false);
  const [clinics, setClinics] = useState<Clinic[]>([]);
  const [loadingClinics, setLoadingClinics] = useState(false);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [beds, setBeds] = useState<Bed[]>([]);
  const [loadingBeds, setLoadingBeds] = useState(false);
  const [selectedFee, setSelectedFee] = useState<string>('');
  const [selectedBedRate, setSelectedBedRate] = useState<string>('');
  // MRN of the patient just saved, shown above the (now empty) form
  const [lastRegisteredMrn, setLastRegisteredMrn] = useState<string>('');
  // Whether that registration also sent a slip — Save alone does not.
  const [lastRegisteredPrinted, setLastRegisteredPrinted] = useState(false);
  // Why that registration's slip did not print, if it did not.
  const [lastPrintError, setLastPrintError] = useState({ mrn: '', error: '' });
  // Shown on the page, not in a native alert: alert() leaves the MIMS Desktop
  // window unable to focus its inputs afterwards.
  const [registerError, setRegisterError] = useState('');

  const router = useRouter();
  const { user } = useAuthStore();
  const { selectedHospital } = useHospitalStore();

  // Check if user has access to register patients
  const allowedRoles = ['SUPER_ADMIN', 'HOSPITAL_ADMIN', 'REGISTRATION_STAFF', 'REGISTRATION_STAFF_MANAGER', 'DOCTOR', 'MAIN_PHARMACY_MANAGER', 'SUB_PHARMACY_MANAGER'];
  const hasAccess = user && allowedRoles.includes(user.role);

  // Registration date — managers and admins only; empty means today.
  const canBackdate = !!user && BACKDATE_ROLES.includes(user.role);
  const [registrationDate, setRegistrationDate] = useState('');
  // The server refuses a future date too; catching it here keeps the desk from
  // losing a filled-in form to a round trip.
  const isFutureDate = !!registrationDate && registrationDate > karachiToday();

  const currentHospitalId = user?.hospitalId || selectedHospital?.id;

  const form = useForm<PatientFormData>({
    resolver: zodResolver(patientSchema),
    defaultValues: {
      fullName: '',
      age: '',
      mobile: '',
      cnic: '',
      idType: 'CNIC' as const,
      gender: 'MALE' as const,
      isGuardian: false,
      guardianType: 'WIFE' as const,
      visitType: 'OPD' as const,
      department: '',
      clinicId: '',
      roomType: '',
      roomId: '',
      bedId: '',
      ward: '',
      bed: '',
      attendingDoctorId: '',
    },
  });

  const visitType = form.watch('visitType');
  const isIndoor = visitType === 'WARD_INDOOR';
  const guardianType = form.watch('guardianType');
  const selectedDepartmentId = form.watch('department');
  const selectedRoomType = form.watch('roomType');
  const selectedRoomId = form.watch('roomId');

  // Fetch clinics when department changes and visit type is OPD
  useEffect(() => {
    if (visitType === 'OPD' && selectedDepartmentId && currentHospitalId) {
      fetchClinics(selectedDepartmentId);
    } else {
      setClinics([]);
      form.setValue('clinicId', '');
    }
  }, [selectedDepartmentId, visitType, currentHospitalId]);

  // Fetch rooms when room type changes and visit type is WARD_INDOOR
  useEffect(() => {
    if (visitType === 'WARD_INDOOR' && selectedRoomType && currentHospitalId) {
      fetchRooms(selectedRoomType);
    } else {
      setRooms([]);
      form.setValue('roomId', '');
    }
  }, [selectedRoomType, visitType, currentHospitalId]);

  // Fetch beds when room changes and visit type is WARD_INDOOR
  useEffect(() => {
    if (visitType === 'WARD_INDOOR' && selectedRoomId && currentHospitalId) {
      fetchBeds(selectedRoomId);
    } else {
      setBeds([]);
      form.setValue('bedId', '');
    }
  }, [selectedRoomId, visitType, currentHospitalId]);

  const fetchClinics = async (departmentId: string) => {
    setLoadingClinics(true);
    try {
      const response = await api.get('/clinics', {
        params: { 
          hospitalId: currentHospitalId, 
          departmentId,
          status: 'ACTIVE'
        },
      });
      const clinicsList = response.data?.data || response.data || [];
      setClinics(clinicsList);
    } catch (error) {
      console.error('Error fetching clinics:', error);
      setClinics([]);
    } finally {
      setLoadingClinics(false);
    }
  };

  const fetchRooms = async (roomType: string) => {
    setLoadingRooms(true);
    try {
      const response = await api.get('/rooms', {
        params: { 
          hospitalId: currentHospitalId, 
          roomType
        },
      });
      const roomsList = response.data?.data || response.data || [];
      setRooms(roomsList);
    } catch (error) {
      console.error('Error fetching rooms:', error);
      setRooms([]);
    } finally {
      setLoadingRooms(false);
    }
  };

  const fetchBeds = async (roomId: string) => {
    setLoadingBeds(true);
    try {
      const response = await api.get('/beds', {
        params: { 
          roomId,
          status: 'AVAILABLE'
        },
      });
      const bedsList = response.data?.data || response.data || [];
      setBeds(bedsList);
    } catch (error) {
      console.error('Error fetching beds:', error);
      setBeds([]);
    } finally {
      setLoadingBeds(false);
    }
  };

  useEffect(() => {
    // Redirect if no access
    if (user && !hasAccess) {
      router.push('/unauthorized');
      return;
    }

    if (currentHospitalId) {
      fetchDepartments();
      fetchDoctors();
    }
  }, [currentHospitalId, user, hasAccess]);

  const fetchDepartments = async () => {
    setLoadingDepartments(true);
    try {
      const response = await api.get(`/departments/hospital/${currentHospitalId}`);
      console.log('Departments API Response:', response.data); // Debug log
      const departmentsList = response.data || [];
      console.log('Departments List:', departmentsList); // Debug log
      setDepartments(departmentsList);
    } catch (error) {
      console.error('Error fetching departments:', error);
    } finally {
      setLoadingDepartments(false);
    }
  };

  const fetchDoctors = async () => {
    setLoadingDoctors(true);
    try {
      const response = await api.get(`/hospitals/${currentHospitalId}/users`, {
        params: { role: 'DOCTOR' },
      });
      const doctorsList = response.data || [];
      setDoctors(doctorsList);
    } catch (error) {
      console.error('Error fetching doctors:', error);
    } finally {
      setLoadingDoctors(false);
    }
  };

  // Filter doctors by selected department
  const filteredDoctors = selectedDepartmentId
    ? doctors.filter(doc => doc.departmentId === selectedDepartmentId)
    : doctors;

  const registerPatient = async (data: PatientFormData, print: boolean) => {
    setSubmitting(true);
    setRegisterError('');
    try {
      if (!currentHospitalId) {
        setRegisterError('Please select a hospital first.');
        return;
      }

      // Patient creation payload (includes visit details for visit record creation)
      const patientPayload = {
        fullName: data.fullName,
        gender: data.gender,
        age: data.age ? Number(data.age) : undefined,
        mobile: data.mobile || undefined,
        cnic: data.cnic || undefined,
        idType: data.idType,
        guardianType: data.isGuardian ? data.guardianType : undefined,
        visitType: data.visitType,
        clinicId: data.clinicId || undefined,
        department: data.department || undefined,
        ward: data.roomId || data.ward || undefined,
        bed: data.bedId || data.bed || undefined,
        attendingDoctorId: data.attendingDoctorId || undefined,
        // An indoor registration admits to a bed now, so it is never backdated.
        ...(canBackdate && registrationDate && data.visitType !== 'WARD_INDOOR'
          ? { registrationDate }
          : {}),
      };

      // For SUPER_ADMIN, pass hospitalId as query param
      const params = user?.role === 'SUPER_ADMIN' && selectedHospital?.id
        ? { hospitalId: currentHospitalId }
        : {};

      const response = await api.post('/patients', patientPayload, { params });
      const patient = response.data;

      if (print) {
        // Print from this page rather than navigating to the patient record:
        // closing the print dialog then leaves the user back on an empty
        // registration form, ready for the next patient. Not awaited, so the
        // form clears at once; a slip that fails to print says so in the
        // banner, since the patient is saved either way.
        const mrn = formatMRN(patient.nrNumber);
        printPatientReceipt(
          {
            ...patient,
            // `department` is stored as an id; the slip needs the name.
            departmentInfo: patient.departmentInfo ?? {
              name: departments.find((d) => d.id === patient.department)?.name,
            },
          },
          selectedHospital?.name || 'Hospital Medical Center',
          user?.fullName,
        ).then((result) => {
          // Only if this is still the latest registration on screen.
          if (!result.printed) {
            setLastPrintError((current) => (current.mrn === mrn ? { mrn, error: result.error } : current));
          }
        });
      }

      setLastRegisteredMrn(formatMRN(patient.nrNumber));
      setLastRegisteredPrinted(print);
      setLastPrintError({ mrn: formatMRN(patient.nrNumber), error: '' });
      form.reset();
      // Cleared deliberately, as on the lab order screen: a backdate is per
      // registration, and carrying it into the next one would misdate it.
      setRegistrationDate('');
      setSelectedFee('');
      setSelectedBedRate('');
    } catch (error: any) {
      setLastRegisteredMrn('');
      setRegisterError(error.response?.data?.message || 'Failed to register patient');
    } finally {
      setSubmitting(false);
    }
  };

  const onSubmit = (data: PatientFormData) => registerPatient(data, true);
  const onSaveOnly = (data: PatientFormData) => registerPatient(data, false);

  return (
    <div className="container mx-auto p-6 max-w-4xl">
      {/* Header */}
      <div className="mb-6">
        <Button variant="ghost" onClick={() => router.back()} className="mb-4">
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>

        <h1 className="text-3xl font-bold text-foreground">Register New Patient</h1>
        <p className="text-muted-foreground mt-1">
          Fill in patient details to generate MRN
        </p>
      </div>

      {registerError && (
        <div
          role="alert"
          className="mb-6 flex items-center gap-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>The patient was not registered: {registerError}</span>
        </div>
      )}

      {/* Confirms the save that just happened — the form itself is back to blank
          for the next patient. */}
      {lastRegisteredMrn && lastPrintError.error && lastPrintError.mrn === lastRegisteredMrn ? (
        <div className="mb-6 flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            Registered <span className="font-semibold">{lastRegisteredMrn}</span>, but the slip did not
            print: {lastPrintError.error} Reprint it from the patient&apos;s record.
          </span>
        </div>
      ) : lastRegisteredMrn && (
        <div className="mb-6 flex items-center gap-2 rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-200">
          <CheckCircle className="h-4 w-4 shrink-0" />
          {lastRegisteredPrinted ? (
            <span>
              Registered <span className="font-semibold">{lastRegisteredMrn}</span> and sent the slip
              to the printer. Ready for the next patient.
            </span>
          ) : (
            <span>
              Registration saved — MR number{' '}
              <span className="font-semibold">{lastRegisteredMrn}</span>. Ready for the next patient.
            </span>
          )}
        </div>
      )}

      {/* Form */}
      <Card>
        <CardHeader>
          <CardTitle>Patient Information</CardTitle>
          <CardDescription>
            Full Name is the only required field — everything else is optional, except that a
            Ward/Indoor (IPD) patient needs a department, doctor, room and bed to be admitted. Switch
            the ID toggle to <span className="font-medium">Other</span> for a passport or foreign
            national ID. When an ID is entered, a matching ID records a new visit against the
            existing MRN. To register a wife or child under the same ID holder, turn on{' '}
            <span className="font-medium">Guardian</span> and pick Wife or Children — they each get
            their own MRN.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
              {/* Personal Information */}
              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Personal Information</h3>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <FormField
                    control={form.control}
                    name="fullName"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Full Name *</FormLabel>
                        <FormControl>
                          <Input placeholder="Enter full name" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="gender"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Gender</FormLabel>
                        <Select onValueChange={field.onChange} value={field.value}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Select gender" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="MALE">Male</SelectItem>
                            <SelectItem value="FEMALE">Female</SelectItem>
                            <SelectItem value="OTHER">Other</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="age"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Age</FormLabel>
                        <FormControl>
                          <Input
                            placeholder="e.g. 24"
                            inputMode="numeric"
                            value={field.value || ''}
                            onChange={(event) => {
                              field.onChange(formatAge(event.target.value));
                            }}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <FormField
                    control={form.control}
                    name="mobile"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Mobile Number</FormLabel>
                        <FormControl>
                          <Input placeholder="03XX-XXXXXXX" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="cnic"
                    render={({ field }) => {
                      const idType = form.watch('idType');
                      const isCnic = idType === 'CNIC';
                      return (
                        <FormItem>
                          <div className="flex items-center justify-between gap-2">
                            <FormLabel>{isCnic ? 'CNIC' : 'ID Number'}</FormLabel>
                            {/* Foreign patients carry passports and other national
                                IDs that do not fit the CNIC format. */}
                            <div className="flex items-center gap-2">
                              <span className={`text-xs ${isCnic ? 'font-medium' : 'text-muted-foreground'}`}>
                                CNIC
                              </span>
                              <Switch
                                id="idType"
                                checked={!isCnic}
                                onCheckedChange={(checked) => {
                                  form.setValue('idType', checked ? 'OTHER' : 'CNIC');
                                  // Formats are incompatible, so start clean
                                  form.setValue('cnic', '', { shouldValidate: false });
                                }}
                              />
                              <span className={`text-xs ${!isCnic ? 'font-medium' : 'text-muted-foreground'}`}>
                                Other
                              </span>
                            </div>
                          </div>
                          <FormControl>
                            <Input
                              placeholder={isCnic ? 'XXXXX-XXXXXXX-X' : 'Passport / other ID number'}
                              value={field.value || ''}
                              onChange={(event) => {
                                // Auto-format digits only for a CNIC; other IDs
                                // are alphanumeric and kept exactly as typed.
                                field.onChange(
                                  isCnic ? formatCnic(event.target.value) : event.target.value,
                                );
                              }}
                            />
                          </FormControl>
                          {!isCnic && (
                            <p className="text-xs text-muted-foreground">
                              Passport or other national ID, entered as printed
                            </p>
                          )}
                          <FormMessage />
                        </FormItem>
                      );
                    }}
                  />

                  <FormField
                    control={form.control}
                    name="isGuardian"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Guardian</FormLabel>
                        <div className="flex h-10 flex-col justify-center gap-2">
                          <div className="flex items-center gap-2">
                            <Switch
                              id="isGuardian"
                              checked={!!field.value}
                              onCheckedChange={(checked) => {
                                field.onChange(checked);
                                if (checked && !form.getValues('guardianType')) {
                                  form.setValue('guardianType', 'WIFE');
                                }
                              }}
                            />
                            <label htmlFor="isGuardian" className="text-sm text-muted-foreground">
                              Register under this CNIC holder
                            </label>
                          </div>
                          {field.value && (
                            <div className="flex items-center gap-2">
                              <span
                                className={`text-sm ${guardianType !== 'CHILD' ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}
                              >
                                Wife
                              </span>
                              <Switch
                                checked={guardianType === 'CHILD'}
                                onCheckedChange={(checked) =>
                                  form.setValue('guardianType', checked ? 'CHILD' : 'WIFE')
                                }
                              />
                              <span
                                className={`text-sm ${guardianType === 'CHILD' ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}
                              >
                                Children
                              </span>
                            </div>
                          )}
                        </div>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </div>

              {/* Visit Information */}
              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Visit Information</h3>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <FormField
                    control={form.control}
                    name="visitType"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Visit Type</FormLabel>
                        <Select onValueChange={field.onChange} value={field.value}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Select visit type" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="OPD">Out-Patient (OPD)</SelectItem>
                            <SelectItem value="EMERGENCY">Emergency</SelectItem>
                            <SelectItem value="WARD_INDOOR">Ward/Indoor (IPD)</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="department"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Department{isIndoor ? ' *' : ''}</FormLabel>
                        <Select 
                          onValueChange={(value) => {
                            field.onChange(value);
                            form.setValue('attendingDoctorId', '');
                            const dept = departments.find(d => d.id === value);
                            if (dept?.consultationFee) {
                              setSelectedFee(`PKR ${dept.consultationFee}`);
                            } else {
                              setSelectedFee('');
                            }
                          }} 
                          value={field.value}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Select department" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {loadingDepartments ? (
                              <div className="px-2 py-4 text-sm text-center">
                                <Loader2 className="h-4 w-4 animate-spin mx-auto" />
                              </div>
                            ) : departments.length === 0 ? (
                              <div className="px-2 py-2 text-sm text-muted-foreground">
                                No departments
                              </div>
                            ) : (
                              departments.map((dept) => (
                                <SelectItem key={dept.id} value={dept.id}>
                                  {dept.name}
                                </SelectItem>
                              ))
                            )}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {/* Clinic selector for OPD */}
                  {visitType === 'OPD' && selectedDepartmentId ? (
                    <FormField
                      control={form.control}
                      name="clinicId"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Clinic</FormLabel>
                          <Select 
                            onValueChange={(value) => {
                              field.onChange(value);
                              const clinic = clinics.find(c => c.id === value);
                              if (clinic) {
                                setSelectedFee(`PKR ${clinic.opdFee}`);
                                form.setValue('attendingDoctorId', clinic.doctor.id);
                              }
                            }} 
                            value={field.value}
                          >
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue placeholder="Select clinic" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {loadingClinics ? (
                                <div className="px-2 py-4 text-sm text-center">
                                  <Loader2 className="h-4 w-4 animate-spin mx-auto" />
                                </div>
                              ) : clinics.length === 0 ? (
                                <div className="px-2 py-2 text-sm text-muted-foreground">
                                  No clinics available
                                </div>
                              ) : (
                                clinics.map((clinic) => (
                                  <SelectItem key={clinic.id} value={clinic.id}>
                                    Dr. {clinic.doctor.fullName} - PKR {clinic.opdFee}
                                  </SelectItem>
                                ))
                              )}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  ) : (
                    <FormField
                      control={form.control}
                      name="attendingDoctorId"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Doctor{isIndoor ? ' *' : ''}</FormLabel>
                          <Select onValueChange={field.onChange} value={field.value}>
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue placeholder="Select doctor" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {loadingDoctors ? (
                                <div className="px-2 py-4 text-sm text-center">
                                  <Loader2 className="h-4 w-4 animate-spin mx-auto" />
                                </div>
                              ) : filteredDoctors.length === 0 ? (
                                <div className="px-2 py-2 text-sm text-muted-foreground">
                                  No doctors available
                                </div>
                              ) : (
                                filteredDoctors.map((doctor) => (
                                  <SelectItem key={doctor.id} value={doctor.id}>
                                    Dr. {doctor.fullName}
                                  </SelectItem>
                                ))
                              )}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                </div>

                {/* Show fee if selected */}
                {selectedFee && visitType !== 'EMERGENCY' && (
                  <p className="text-sm font-medium text-green-600">
                    💰 Consultation Fee: {selectedFee}
                  </p>
                )}

                {/* Flat emergency registration fee */}
                {visitType === 'EMERGENCY' && (
                  <p className="text-sm font-medium text-red-600">
                    🚨 Emergency Registration Fee: PKR 20 (collected at the counter; a slip is generated)
                  </p>
                )}

                {/* Ward/Bed for Indoor patients */}
                {visitType === 'WARD_INDOOR' && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {/* Room Type */}
                      <FormField
                        control={form.control}
                        name="roomType"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Room Type</FormLabel>
                            <Select 
                              onValueChange={(value) => {
                                field.onChange(value);
                                form.setValue('roomId', '');
                                form.setValue('bedId', '');
                              }} 
                              value={field.value}
                            >
                              <FormControl>
                                <SelectTrigger>
                                  <SelectValue placeholder="Select room type" />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                {ROOM_TYPES.map((type) => (
                                  <SelectItem key={type.value} value={type.value}>
                                    {type.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {/* Room */}
                      {selectedRoomType && (
                        <FormField
                          control={form.control}
                          name="roomId"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Room{isIndoor ? ' *' : ''}</FormLabel>
                              <Select 
                                onValueChange={(value) => {
                                  field.onChange(value);
                                  form.setValue('bedId', '');
                                }} 
                                value={field.value}
                              >
                                <FormControl>
                                  <SelectTrigger>
                                    <SelectValue placeholder="Select room" />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                  {loadingRooms ? (
                                    <div className="px-2 py-4 text-sm text-center">
                                      <Loader2 className="h-4 w-4 animate-spin mx-auto" />
                                    </div>
                                  ) : rooms.length === 0 ? (
                                    <div className="px-2 py-2 text-sm text-muted-foreground">
                                      No rooms available
                                    </div>
                                  ) : (
                                    rooms.map((room) => (
                                      <SelectItem key={room.id} value={room.id}>
                                        Room {room.roomNumber}
                                      </SelectItem>
                                    ))
                                  )}
                                </SelectContent>
                              </Select>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      )}

                      {/* Bed */}
                      {selectedRoomId && (
                        <FormField
                          control={form.control}
                          name="bedId"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Bed{isIndoor ? ' *' : ''}</FormLabel>
                              <Select 
                                onValueChange={(value) => {
                                  field.onChange(value);
                                  const bed = beds.find(b => b.id === value);
                                  if (bed) {
                                    const rate = bed.dailyRate || bed.room?.dailyRate || 0;
                                    setSelectedBedRate(`PKR ${rate}/day`);
                                  }
                                }} 
                                value={field.value}
                              >
                                <FormControl>
                                  <SelectTrigger>
                                    <SelectValue placeholder="Select bed" />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                  {loadingBeds ? (
                                    <div className="px-2 py-4 text-sm text-center">
                                      <Loader2 className="h-4 w-4 animate-spin mx-auto" />
                                    </div>
                                  ) : beds.length === 0 ? (
                                    <div className="px-2 py-2 text-sm text-muted-foreground">
                                      No beds available
                                    </div>
                                  ) : (
                                    beds.map((bed) => {
                                      const rate = bed.dailyRate || bed.room?.dailyRate || 0;
                                      return (
                                        <SelectItem key={bed.id} value={bed.id}>
                                          Bed {bed.bedNumber} - PKR {rate}/day
                                        </SelectItem>
                                      );
                                    })
                                  )}
                                </SelectContent>
                              </Select>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      )}
                    </div>

                    {/* Show bed rate if selected */}
                    {selectedBedRate && (
                      <p className="text-sm font-medium text-blue-600">
                        💵 Daily Rate: {selectedBedRate}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Registration date — managers and admins only. Hidden entirely
                  for desk staff, who cannot backdate. */}
              {canBackdate && (
                <div className="space-y-2 rounded-md border p-4">
                  <p className="text-sm font-medium">Registration Date</p>
                  {visitType === 'WARD_INDOOR' ? (
                    <p className="text-xs text-muted-foreground">
                      A Ward/Indoor registration admits the patient to a bed now, so it is always dated today.
                    </p>
                  ) : (
                    <>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <DateInput
                          value={registrationDate}
                          onChange={setRegistrationDate}
                          placeholder="Today"
                          aria-label="Registration date"
                          className="w-52"
                          withCalendar
                        />
                        {registrationDate && (
                          <Button type="button" variant="ghost" size="sm" onClick={() => setRegistrationDate('')}>
                            Use today
                          </Button>
                        )}
                      </div>
                      {isFutureDate && (
                        <p className="text-xs text-rose-600">
                          A patient cannot be registered on a future date.
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground">
                        {registrationDate
                          ? 'This registration, its MRN, visit number, token and receipt will be dated to the day above. Backdating is recorded in the audit log.'
                          : 'Leave empty for today. A past date can be set for a registration written on paper earlier.'}
                      </p>
                    </>
                  )}
                </div>
              )}

              {/* Submit */}
              <div className="flex justify-between gap-4 pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={form.handleSubmit(onSaveOnly)}
                  disabled={submitting || isFutureDate}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4 mr-2" />
                      Save
                    </>
                  )}
                </Button>

                <div className="flex gap-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => router.back()}
                    disabled={submitting}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={submitting || isFutureDate}>
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      <>
                        <Printer className="h-4 w-4 mr-2" />
                        Save and Print
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </form>
          </Form>
        </CardContent>
      </Card>
    </div>
  );
}
