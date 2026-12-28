  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !selectedMember) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await verifyStaffCodeForMember(code, selectedMember);
      if (res.ok && res.staffId) {
        setCode('');
        onStaffAuthenticated(selectedMember);
        return;
      }
      setErrorMsg('Kode staf tidak valid. Silakan coba lagi.');
      if (selectedHasCode && code.trim()) {
        onFailedAttempt(selectedMember.name, 0, false);
      }
      setCode('');
    } finally {
      setSubmitting(false);
    }
  };
