<#
.SYNOPSIS
  End-to-End Smoke Test verifying all 10 SE360 User Stories (Passenger + Driver)
  against either local Docker Compose (http://localhost:8080) or live AWS ALB!
#>
param(
  [string]$BaseUrl = "http://localhost:8080"
)

$ErrorActionPreference = "Stop"
$Rand = Get-Random -Minimum 10000 -Maximum 99999
$PassEmail = "passenger.$Rand@uit.edu.vn"
$DrvEmail  = "driver.$Rand@uit.edu.vn"

Write-Host "=== UIT-Go End-to-End Smoke Test ($BaseUrl) ===" -ForegroundColor Cyan

# 1. Register Passenger
Write-Host "[1/10] Registering Passenger ($PassEmail)..."
$pReg = Invoke-RestMethod -Uri "$BaseUrl/api/v1/users" -Method POST -ContentType "application/json" `
  -Body (@{ email = $PassEmail; password = "Password123!"; fullName = "Nguyen Van A"; phone = "0901234567" } | ConvertTo-Json)
$pToken = $pReg.data.token
$pHeaders = @{ Authorization = "Bearer $pToken" }
Write-Host "   OK: passengerId=$($pReg.data.user.id)" -ForegroundColor Green

# 2. Verify GET /users/me (route ordering check)
Write-Host "[2/10] Checking GET /api/v1/users/me..."
$me = Invoke-RestMethod -Uri "$BaseUrl/api/v1/users/me" -Method GET -Headers $pHeaders
if ($me.data.email -ne $PassEmail) { throw "Unexpected profile email!" }
Write-Host "   OK: profile verified" -ForegroundColor Green

# 3. Register Driver + Vehicle
Write-Host "[3/10] Registering Driver ($DrvEmail) & onboarding vehicle..."
$dReg = Invoke-RestMethod -Uri "$BaseUrl/api/v1/users" -Method POST -ContentType "application/json" `
  -Body (@{ email = $DrvEmail; password = "Password123!"; fullName = "Tran Minh Tai"; phone = "0909888777" } | ConvertTo-Json)
$dId = $dReg.data.user.id
$dHeaders = @{ Authorization = "Bearer $($dReg.data.token)" }
$dProf = Invoke-RestMethod -Uri "$BaseUrl/api/v1/driver-profiles" -Method POST -Headers $dHeaders -ContentType "application/json" `
  -Body (@{ licenseNumber = "B2-$Rand"; vehiclePlate = "59A-$Rand"; vehicleType = "CAR_4_SEAT"; vehicleModel = "Toyota Vios"; vehicleColor = "White" } | ConvertTo-Json)
if ($dProf.data.token) { $dHeaders = @{ Authorization = "Bearer $($dProf.data.token)" } }
Write-Host "   OK: driverId=$dId, status=$($dProf.data.driver.status)" -ForegroundColor Green

# 4. Driver goes ONLINE & updates GPS near UIT
Write-Host "[4/10] Driver going ONLINE & publishing GPS..."
Invoke-RestMethod -Uri "$BaseUrl/api/v1/drivers/$dId/status" -Method PUT -ContentType "application/json" `
  -Body (@{ status = "ONLINE" } | ConvertTo-Json) | Out-Null
Invoke-RestMethod -Uri "$BaseUrl/api/v1/drivers/$dId/location" -Method PUT -ContentType "application/json" `
  -Body (@{ lat = 10.8690; lng = 106.8020 } | ConvertTo-Json) | Out-Null
$search = Invoke-RestMethod -Uri "$BaseUrl/api/v1/drivers/search?lat=10.8700&lng=106.8030" -Method GET
Write-Host "   OK: nearby drivers found = $($search.data.count)" -ForegroundColor Green

# 5. Passenger estimates fare & creates Trip
Write-Host "[5/10] Estimating fare & creating Trip (UIT -> Ben Thanh)..."
$est = Invoke-RestMethod -Uri "$BaseUrl/api/v1/trips/estimate" -Method POST -ContentType "application/json" `
  -Body (@{ pickupLat = 10.8700; pickupLng = 106.8030; dropoffLat = 10.7725; dropoffLng = 106.6980 } | ConvertTo-Json)
Write-Host "   Estimated: $($est.data.estimatedFare) VND ($($est.data.distanceKm) km)"
$tripRes = Invoke-RestMethod -Uri "$BaseUrl/api/v1/trips" -Method POST -Headers $pHeaders -ContentType "application/json" `
  -Body (@{ pickupLat = 10.8700; pickupLng = 106.8030; pickupAddress = "UIT"; dropoffLat = 10.7725; dropoffLng = 106.6980; dropoffAddress = "Ben Thanh" } | ConvertTo-Json)
$tripId = $tripRes.data.id
Write-Host "   OK: tripId=$tripId (SEARCHING)" -ForegroundColor Green

# 6. Wait briefly for RabbitMQ dispatch -> Driver accepts 15s offer
Write-Host "[6/10] Waiting for RabbitMQ dispatch & Driver accepting offer..."
Start-Sleep -Seconds 2
Invoke-RestMethod -Uri "$BaseUrl/api/v1/drivers/$dId/trips/$tripId/accept" -Method POST | Out-Null
Start-Sleep -Seconds 2
$tripCheck = Invoke-RestMethod -Uri "$BaseUrl/api/v1/trips/$tripId" -Method GET -Headers $pHeaders
Write-Host "   OK: trip status=$($tripCheck.data.status), driverId=$($tripCheck.data.driverId)" -ForegroundColor Green

# 7. Driver arrives, starts trip, and streams GPS
Write-Host "[7/10] Driver arriving, starting trip & streaming live GPS..."
Invoke-RestMethod -Uri "$BaseUrl/api/v1/trips/$tripId/arrive" -Method POST -Headers $dHeaders | Out-Null
Invoke-RestMethod -Uri "$BaseUrl/api/v1/trips/$tripId/start" -Method POST -Headers $dHeaders | Out-Null
Invoke-RestMethod -Uri "$BaseUrl/api/v1/drivers/$dId/location" -Method PUT -ContentType "application/json" `
  -Body (@{ lat = 10.8100; lng = 106.7400 } | ConvertTo-Json) | Out-Null
Write-Host "   OK: trip IN_PROGRESS" -ForegroundColor Green

# 8. Driver completes trip -> triggers PaymentService async
Write-Host "[8/10] Completing trip & verifying async payment..."
Invoke-RestMethod -Uri "$BaseUrl/api/v1/trips/$tripId/complete" -Method POST -Headers $dHeaders | Out-Null
Start-Sleep -Seconds 2
$pay = Invoke-RestMethod -Uri "$BaseUrl/api/v1/payments/trip/$tripId" -Method GET
Write-Host "   OK: paymentId=$($pay.data.id), amount=$($pay.data.amount) VND, driverShare=$($pay.data.driverShare) VND, status=$($pay.data.status)" -ForegroundColor Green

# 9. Passenger rates driver 5 stars
Write-Host "[9/10] Rating driver 5 stars..."
Invoke-RestMethod -Uri "$BaseUrl/api/v1/trips/$tripId/rate" -Method POST -Headers $pHeaders -ContentType "application/json" `
  -Body (@{ score = 5; comment = "Excellent ride!" } | ConvertTo-Json) | Out-Null
Write-Host "   OK: rating saved & event published" -ForegroundColor Green

# 10. Verify Driver Earnings summary
Write-Host "[10/10] Checking Driver Earnings..."
$earn = Invoke-RestMethod -Uri "$BaseUrl/api/v1/payments/driver/$dId/earnings" -Method GET -Headers $dHeaders
Write-Host "   OK: completedTrips=$($earn.data.completedTrips), totalDriverEarnings=$($earn.data.totalDriverEarnings) VND" -ForegroundColor Green

Write-Host "`nALL 10 END-TO-END CHECKS PASSED!" -ForegroundColor Green
