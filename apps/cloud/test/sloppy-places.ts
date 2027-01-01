import { saidAs } from "../src/find/words.ts";
import { sql, wordRows } from "./fake-places.ts";

const PLACES_AROUND_DAYTON = `
Lucky Dragon|restaurant food and drink restaurant asian restaurant east asian restaurant chinese restaurant|20 S Main St|90|15|
Fifth Third Bank|bank or credit union services and business financial service bank or credit union|One South Main Street|100|37|
Subway|casual eatery food and drink casual eatery sandwich shop|45 S Main St|92|39|
CoinFlip Bitcoin ATM, RTA One Stoppe||4 S Main St|94|45|773
Greater Dayton Rta|public transit facility or service travel and transportation ground transport facility or service public transit facility or service bus station|4 S Main St Ste C|77|46|
Dayton Pest Control|home service services and business home service pest control service|31 S Main St  Ste 419|95|66|
PNC Bank|bank or credit union services and business financial service bank or credit union|6 N Main St|92|116|
Table 33|restaurant food and drink restaurant north american restaurant american restaurant|45 W 4th St|97|134|
Cold Beer & Cheeseburgers|restaurant food and drink restaurant meat restaurant burger restaurant|33 S Jefferson St|92|144|
Gem City Locksmith|home service services and business home service key and locksmith|4 S Main St|77|152|
Instant Tax Service|financial service services and business financial service tax service|12 S Ludlow St|92|160|888
LibertyX Bitcoin ATM|atm services and business financial service atm|32 S Ludlow St|85|162|800
CVS Beauty|shopping shopping|32 N Ludlow St|53|185|800
U.S. Bank Branch|bank or credit union services and business financial service bank or credit union|10 N Ludlow St|92|190|
Modern Eye|vision or eye care clinic health care outpatient care facility vision or eye care clinic optometry|110 E 3rd St|97|196|
U.S. Bank ATM|atm services and business financial service atm|10 N Ludlow St|85|200|800
Downtown Dayton Optical|fashion and apparel store shopping fashion and apparel store eyewear store|112 E 3rd St|92|202|
Mitchell's Floral Gallery|flowers and gifts store shopping specialty store flowers and gifts store florist|110 N Main St Ste 130|55|202|
Eye Care Locale|vision or eye care clinic health care outpatient care facility vision or eye care clinic optometry|40 N Main St Ste 30|92|213|
Crowne Plaza Dayton|hotel lodging hotel|33 E 5th St|92|233|
United States Postal Service|shipping or delivery service services and business shipping or delivery service post office|36 N Ludlow St|100|235|800
Boston Stoker Coffee Co.|coffee shop food and drink non alcoholic beverage venue coffee shop|34 W 2nd St|99|243|
My Favorite Muffin|casual eatery food and drink casual eatery bagel shop|40 N Main St|92|253|
Dayton Public Schools|community and government community and government|136 S Ludlow St|92|260|
Miami Valley Hospital|hospital health care hospital||60|275|
Spaghetti Warehouse|restaurant food and drink restaurant european restaurant mediterranean restaurant italian restaurant|36 W 5th St|99|280|
Greyhound Bus Lines|travel and transportation travel and transportation|111 E 5th St|61|284|
Starbucks Coffee Company|coffee shop food and drink non alcoholic beverage venue coffee shop|1 W 2nd St|99|285|
Jackson Hewitt Tax Service|financial service services and business financial service trusts|144 E 3rd St|92|287|
Rion, Rion & Rion|attorney or law firm services and business legal service attorney or law firm|130 W 2nd St|100|313|
Roto-Rooter Plumbing & Water Cleanup|home service services and business home service plumbing|204 South Ludlow Street|92|313|
A+ Cleaners|laundry service services and business laundry service dry cleaning|105 E 2nd St|92|319|
Lobster on a Roll|restaurant food and drink restaurant seafood restaurant|200 S Jefferson St|92|325|
RTA|travel and transportation travel and transportation|E 4th St|84|336|
Hertz Rent A Car|rental service services and business rental service vehicle rental service car rental service|130 W 2nd St Ste 736|55|343|
Vintage barber shop|personal or beauty service lifestyle services personal or beauty service hair salon|110 W 5th St|99|344|
Victoria Theatre|theatre venue arts and entertainment performing arts venue theatre venue|138 N Main St|93|346|
Dayton Philharmonic|music venue arts and entertainment performing arts venue music venue|Benjamin & Marian Schuster Performing Arts Center at Dayton Live, 138 N Main St|94|347|
Uno Pizzeria & Grill|restaurant food and drink restaurant special diet restaurant gluten free restaurant|126 N Main St|99|348|
Aaa Downtown Dayton Tire And Auto Service|automotive service travel and transportation vehicle service automotive service tire shop|200 E 3rd St|100|355|
Sa-Bai Asian Cuisine|restaurant food and drink restaurant asian restaurant|200 S Jefferson St|92|358|
Dayton Bail Bonds|financial service services and business financial service|137 N Main St #401|77|365|
Hotel Ardent Dayton Downtown, Tapestry Collection by Hilton|hotel lodging hotel|137 N Main St|98|367|326
The Neon|movie theater arts and entertainment movie theater drive in theater|130 E 5th St|96|373|
Subway|casual eatery food and drink casual eatery sandwich shop|125 N Ludlow St|96|373|
Marilyn's Grill|restaurant food and drink restaurant north american restaurant american restaurant southern american restaurant|143 N Main St|77|373|
Dayton Metro Library - Main|library education library|215 E 3rd St|97|377|
Hauer Music|books music and video store shopping specialty store books music and video store music and dvd store|120 S Patterson Blvd|77|394|
CrossFit Dayton|gym sports and recreation sport or fitness facility gym|150 S Patterson Blvd|92|396|
Smokin' bbq|restaurant food and drink restaurant meat restaurant barbecue restaurant|200 E 5th St|92|408|
Freddy Fazbear's Pizza|restaurant food and drink restaurant european restaurant mediterranean restaurant italian restaurant|Alter Road, Dayton , 45402, United States|77|408|714
Mamma E Mia Trattoria|restaurant food and drink restaurant european restaurant mediterranean restaurant italian restaurant|131 N Ludlow St|92|412|
Sinclair Community College|college university education place of learning college university|214 S Wilkinson St|92|414|
Arby's|fast food restaurant food and drink casual eatery fast food restaurant|160 S Patterson Blvd|99|414|
Liu Garden|restaurant food and drink restaurant asian restaurant east asian restaurant chinese restaurant|210 N Main St|92|415|
Budget Car Rental|rental service services and business rental service vehicle rental service car rental service|33 E 1st St|99|416|
Avis Car Rental|rental service services and business rental service vehicle rental service car rental service|33 E 1st St|100|418|
Dayton Police Department Jail Info|police station community and government public safety service police station|41 N Perry St|86|436|
U.S. Bank|bank or credit union services and business financial service bank or credit union bank|222 N Main St|77|439|888
Dayton Transmission Repair|automotive service travel and transportation vehicle service automotive service automotive repair|215 S Patterson Blvd|99|440|
Pizzaman Frank|restaurant food and drink restaurant european restaurant mediterranean restaurant italian restaurant|223 N Main St|92|464|
Fifth Third Bank|bank or credit union services and business financial service bank or credit union|111 W 1st St|92|468|
Yummy Burger|restaurant food and drink restaurant meat restaurant burger restaurant|315 E 3rd St|95|474|
Jimmy John's|food service lifestyle services food service food delivery service|220 N Main St|98|479|
Centerville Family Dental|dental clinic health care outpatient care facility dental clinic|111 W 1st St|55|481|
Marion's Piazza|restaurant food and drink restaurant european restaurant mediterranean restaurant italian restaurant pizza restaurant|241 N Main St|97|496|
Omega Music|second hand store shopping second hand store second hand clothing store|318 E 5th St|97|502|
Dayton Police Department|police station community and government public safety service police station|335 W Third St|91|515|
Jay's Seafood|restaurant food and drink restaurant seafood restaurant|225 E 6th St|99|516|
Bradley Automotive Service|automotive service travel and transportation vehicle service automotive service automotive repair|400 E 3rd St|99|516|
Sinclair Community College|college university education place of learning college university|444 W 3rd St|100|528|
Lily's Dayton|restaurant food and drink restaurant north american restaurant american restaurant|329 E 5th St|99|533|
All-Side Roofing & Restoration LLC|home service services and business home service ceiling and roofing repair and service roofing|226 E 6th St|92|539|
Olive, an urban dive|restaurant food and drink restaurant north american restaurant american restaurant|416 E 3rd St|92|543|
Sinclair Community College|college university education place of learning college university|33 Eaker St|65|545|800
Thai 9|restaurant food and drink restaurant asian restaurant southeast asian restaurant thai restaurant|11 Brown St|99|549|
Montgomery County Sheriff's Office Dayton Ohio|police station community and government public safety service police station|345 W 2nd St|99|571|
Hicks Barber Shop & Shave Parlor|personal or beauty service lifestyle services personal or beauty service barber|16 Brown St|92|572|
Inn Port Lodging|hotel lodging hotel|22 Brown St|100|575|
Miami Valley Regional Crime Lab|police station community and government public safety service police station|361 W Third St|92|587|
Sherwood Florist|flowers and gifts store shopping specialty store flowers and gifts store florist|444 W 3rd St|77|594|
Miami Valley Hospital|hospital health care hospital|360 S Main St|81|596|
America's Packard Museum|museum arts and entertainment museum history museum|420 S Ludlow St|100|610|
Blind Bob's|music venue arts and entertainment performing arts venue music venue|430 E 5th St|97|624|
Canal Street Tavern|music venue arts and entertainment performing arts venue music venue|308 E 1st St|97|629|
Dayton Primary & Urgent Care|health care health care|301 W 1st St Ste 100|92|631|
Square One Salon and Spa|personal or beauty service lifestyle services personal or beauty service beauty salon|506 E 3rd St|99|635|
Ned Peppers Bar|bar food and drink alcoholic beverage venue bar|419 E 5th St|99|644|
McDonald's|fast food restaurant food and drink casual eatery fast food restaurant|410 S Main St|100|646|
Gulzar's Indian Cuisine|restaurant food and drink restaurant asian restaurant south asian restaurant indian restaurant|219 N Patterson Blvd|99|649|
Downtown Dayton YMCA|gym sports and recreation sport or fitness facility gym|316 N Wilkinson St|77|650|
Winans Coffee & Chocolate|cafe food and drink casual eatery cafe|221 N Patterson Blvd|100|653|
Exotic Fantasies|books music and video store shopping specialty store books music and video store bookstore|444 E 5th St|99|658|
RiverScape MetroPark|park sports and recreation park|237 E Monument Ave|99|682|
Bonnett's Book Store|books music and video store shopping specialty store books music and video store bookstore|502 E 5th St|92|721|
AC Hotel Dayton|hotel lodging hotel|124 Madison St|99|721|
Troll Pub at the Wheelhouse|casual eatery food and drink casual eatery gastropub|216 Wayne Ave|100|730|
Fairfield by Marriott Inn & Suites Dayton Downtown|hotel lodging hotel|305 E Monument Ave|100|741|
Ohio Bureau Of Motor Vehicles|government department community and government government office government department department of motor vehicles|451 W 3rd St|99|766|
Snap Fitness|gym sports and recreation sport or fitness facility gym|312 N Patterson Blvd|99|773|
Press Coffee Bar|coffee shop food and drink non alcoholic beverage venue coffee shop|257 Wayne Ave|99|778|
Trolley Stop|casual eatery food and drink casual eatery gastropub|530 E 5th St|100|787|
Dayton Dragons|sport team sports and recreation sport team professional sport team|220 N Patterson Blvd|95|792|
Yellow Cab Tavern Kitchen|restaurant food and drink restaurant european restaurant mediterranean restaurant italian restaurant pizza restaurant|700 E 4th St|77|841|
Walt's Taxi Cab||700 E 4th St|85|859|
Grismer Tire|automotive service travel and transportation vehicle service automotive service automotive repair|427 Washington St|77|861|
York Electric Inc|home service services and business home service electrician|530 E 2nd St|92|865|
Sherwin-Williams|hardware home and garden store shopping specialty store hardware home and garden store hardware store|70 Walnut St|100|883|
Dublin Pub|casual eatery food and drink casual eatery gastropub|300 Wayne Ave|99|898|
Dayton Fire Station 11|fire station community and government public safety service fire station|145 Warren St|99|916|
White-Allen Chevrolet|auto dealer shopping vehicle dealer auto dealer|442 N Main St|100|933|
Kens Automotive|automotive service travel and transportation vehicle service automotive service automotive repair|803 S Ludlow St|89|952|
Jimmy's - Italian Cuisine & Bar|restaurant food and drink restaurant european restaurant mediterranean restaurant italian restaurant|824 E 5th St|99|952|
Enterprise|rental service services and business rental service vehicle rental service car rental service|500 N Main St|99|1001|
Dayton Theatre Guild|media service services and business media service theatrical production|430 Wayne Ave|98|1008|
Goodwill Easter Seals|social or community service community and government social or community service|660 S Main St|99|1037|
Wheat Penny Oven and Bar|restaurant food and drink restaurant european restaurant mediterranean restaurant italian restaurant|515 Wayne Ave|99|1042|
Septic Tank Dayton Ohio||1111 E 5th St Unit 3324|90|1047|
Bricher Plumbing Co.|home service services and business home service hvac service|603 Wayne Ave|92|1111|
Carroll-Wuertz Tire Company - Goodyear Authorized Dealer|automotive service travel and transportation vehicle service automotive service tire shop|730 South Patterson Boulevard|100|1126|
Greater Dayton RTA|travel service travel and transportation travel service|600 Longworth St|92|1126|
United States Postal Service|shipping or delivery service services and business shipping or delivery service post office|1111 E 5th St|98|1129|800
Dayton Towers|historic site cultural and historic historic site|425 Dayton Towers Dr|99|1137|888
White Allen Honda|auto dealer shopping vehicle dealer auto dealer|630 N Main St|100|1146|
The Dayton Art Institute|museum arts and entertainment museum art museum|456 Belmonte Park N|97|1177|
Dayton Children's Hospital Human Resources|hospital health care hospital|241 Taylor St #301|92|1189|
University of Dayton Research Institute|college university education place of learning college university|711 E Monument Ave|99|1211|
Sinclair Community College|college university education place of learning college university|S Edwin C Moses Blvd|94|1239|
Ghostlight Coffee (midtown)|coffee shop food and drink non alcoholic beverage venue coffee shop|800 S Patterson Blvd|96|1254|
Old Scratch Pizza|restaurant food and drink restaurant european restaurant mediterranean restaurant italian restaurant pizza restaurant|812 S Patterson Blvd|99|1255|
BIGGBY COFFEE|coffee shop food and drink non alcoholic beverage venue coffee shop|418 Warren St|99|1257|
D's Barbershop|personal or beauty service lifestyle services personal or beauty service barber|426 Warren St|92|1280|
Cassano's Pizza King|restaurant food and drink restaurant european restaurant mediterranean restaurant italian restaurant pizza restaurant|430 Warren St|92|1284|888
The UPS Store|printing service services and business printing service|436 WARREN ST|97|1290|
Dayton Cultural & Rta Transit Center|travel and transportation travel and transportation|40 S Edwin C Moses Blvd|59|1297|
Bates Electric|home service services and business home service electrician|902 E 2nd St|92|1327|
BubbleShine Laundry|laundry service services and business laundry service|450 N Main St #100|77|1352|
Reichard Buick GMC|auto dealer shopping vehicle dealer auto dealer|161 Salem Ave|99|1389|
LabCorp|diagnostics imaging or lab service health care outpatient care facility diagnostics imaging or lab service laboratory testing|1 Elizabeth Pl|86|1408|
China Cottage|restaurant food and drink restaurant asian restaurant east asian restaurant chinese restaurant|784 N Main St|50|1410|
Subway|casual eatery food and drink casual eatery sandwich shop|One Elizabeth Place Suite WMP-1070|99|1428|
BHA Piano Center|musical instrument and pro audio store shopping specialty store musical instrument and pro audio store musical instrument store|868 S Patterson Blvd|99|1430|
LibertyX Bitcoin ATM|atm services and business financial service atm|727 W Third St|85|1438|800
Kindred Hospital Dayton|hospital health care hospital|707 S Edwin C Moses Blvd|100|1451|
Onefifteen Crisis Stabilization Services|diagnostics imaging or lab service health care outpatient care facility diagnostics imaging or lab service doctors office|707 S Edwin C Moses Blvd|75|1460|
The Vet Center|behavioral or mental health clinic health care outpatient care facility behavioral or mental health clinic counseling|627 S Edwin C Moses Blvd|52|1461|
Jw Roofing|home service services and business home service ceiling and roofing repair and service roofing|910 S Patterson Blvd|92|1501|
The Dirty Gym|gym sports and recreation sport or fitness facility gym|1111 E 2nd St|99|1547|
Dayton Public Schools|place of learning education place of learning school|245 Salem Ave|83|1565|
Taxi|taxi or ride share service travel and transportation ground transport facility or service taxi or ride share service taxi service|1124 E 2nd St|85|1565|
St Vincent Hotel|hotel lodging hotel|120 W Apple St|100|1576|
Miami Valley Hospital Dental Center|outpatient care facility health care outpatient care facility|1 Wyoming St|81|1582|855
Miami Valley Hospital|hospital health care hospital|1 Wyoming St|98|1588|
Miami Valley Emergency Specialists|emergency department health care emergency or urgent care facility emergency department|1 Wyoming St|84|1595|
Five Star Plumbing Services LLC||1009 S Main St|85|1601|
Family Dollar|discount store shopping discount store|1125 Wayne Ave|96|1642|
LibertyX Bitcoin ATM|atm services and business financial service atm|1125 Wayne Ave|85|1652|800
Dippin' Dots|casual eatery food and drink casual eatery dessert shop ice cream shop|1061 S Main St|77|1681|
Fifth Street Brewpub|restaurant food and drink restaurant bar and grill restaurant|1600 E 5th St|99|1682|
The Magic Hamper Laundromat|laundry service services and business laundry service laundromat|219 Wyoming St|99|1688|
Taco Bell|fast food restaurant food and drink casual eatery fast food restaurant|1000 Brown Street|97|1713|
Benjamin's the Burger Master|restaurant food and drink restaurant meat restaurant burger restaurant|1000 N Main St|99|1801|
Wat Da Pho Express - University of Dayton|restaurant food and drink restaurant asian restaurant southeast asian restaurant vietnamese restaurant|1047 Brown St|98|1820|
South Park Tavern|casual eatery food and drink casual eatery gastropub|1301 Wayne Ave|98|1843|
Sunoco Gas Station|gas station travel and transportation fueling station gas station|1737 E 5th St|92|1869|
Subway|casual eatery food and drink casual eatery sandwich shop|1103 Brown St|96|1870|
Ginger and Spice Asian Bistro|restaurant food and drink restaurant asian restaurant|1105 Brown St|97|1875|
LibertyX Bitcoin ATM|atm services and business financial service atm|1737 E 5th St|85|1876|800
Hickory Bar-B-Q|restaurant food and drink restaurant meat restaurant barbecue restaurant|1082 Brown St|98|1902|
Wendy’s|fast food restaurant food and drink casual eatery fast food restaurant|1111 Edwin C Moses Blvd|77|1913|
Laundromato|laundry service services and business laundry service laundromat|1612 E 3rd St|92|1914|
Chase Bank|bank or credit union services and business financial service bank or credit union|1158 W Third St|100|1928|
Family Dollar|discount store shopping discount store|1130 N Main St|92|1930|
Burger King|fast food restaurant food and drink casual eatery fast food restaurant|1129 Brown St|97|1930|
Atherton Plumbing|home service services and business home service plumbing|705 Albany St|92|1971|
United States Postal Service|shipping or delivery service services and business shipping or delivery service post office|557 Salem Ave|92|1980|800
Thackers Donuts|casual eatery food and drink casual eatery bagel shop|1712 E 3rd St|77|1981|
Square One Salon and Spa|personal or beauty service lifestyle services personal or beauty service beauty salon|1132 Brown St|99|2004|
Five Guys|restaurant food and drink restaurant meat restaurant burger restaurant|1143 Brown Street|99|2006|
Dollar General|discount store shopping discount store|1431 Wayne Ave|92|2008|
Skyline Chili|fast food restaurant food and drink casual eatery fast food restaurant|1153 Brown St|99|2023|
RockItCoin Bitcoin ATM|atm services and business financial service atm|1918 E 5th St|98|2029|888
Cold Stone Creamery|casual eatery food and drink casual eatery dessert shop ice cream shop|135 Jasper Street,|99|2031|
Jimmy John's|casual eatery food and drink casual eatery sandwich shop|1157 Brown St|99|2034|
Arby's|fast food restaurant food and drink casual eatery fast food restaurant|1200 Brown St Ste 100|92|2036|
North Village Chinese Restaurant|restaurant food and drink restaurant asian restaurant east asian restaurant chinese restaurant|137 Jasper St|97|2041|
Bates Electric|hardware home and garden store shopping specialty store hardware home and garden store building supply store|902 E 2nd St|77|2061|
Panera Bread|casual eatery food and drink casual eatery bakery|1203 Brown Street|99|2063|
Cassano's Pizza King|fast food restaurant food and drink casual eatery fast food restaurant|1200 Brown St Ste 110|91|2069|888
Shell|gas station travel and transportation fueling station gas station|1224 S Main St|99|2070|
Safe House Music Studios Inc.|media service services and business media service recording and rehearsal studio|919 N Keowee St  Ste B|92|2077|
Box 21 Emergency Support Services|home service services and business home service fire protection service|130 E Helena St|84|2083|
Rapid Fired Pizza|restaurant food and drink restaurant european restaurant mediterranean restaurant italian restaurant pizza restaurant|1200 Brown St Ste 110|92|2088|
Wendy's|fast food restaurant food and drink casual eatery fast food restaurant|1507 Wayne Avenue|99|2089|
Zombie Dogz|fast food restaurant food and drink casual eatery fast food restaurant|1200 Brown St|92|2111|
Smashburger|restaurant food and drink restaurant meat restaurant burger restaurant|1200 Brown St  Ste 190|98|2121|
Speedway|gas station travel and transportation fueling station gas station|121 East Stewart Street|100|2126|
Birkenstock|fashion and apparel store shopping fashion and apparel store shoe store|1200 Brown St Ste 120|77|2130|
Concentra Urgent Care|medical service health care medical service medical service organization|228 Troy St|100|2136|
Salvation Army|civic organization community and government civic organization charity organization|1630 E 2nd St|66|2137|
Roy’s Lockshop|home service services and business home service key and locksmith|1901 E 3rd St|97|2164|
Walgreens|pharmacy and drug store shopping specialty store pharmacy and drug store drugstore|1542 Wayne Ave|99|2210|
Walgreens|travel service travel and transportation travel service passport and visa service|1542 Wayne Ave|97|2210|
Kroger|food and beverage store shopping food and beverage store grocery store|1555 Wayne Ave|100|2218|
University of Dayton School of Engineering|college university education place of learning college university|300 Park Dr|77|2250|
University of Dayton School of Law|attorney or law firm services and business legal service attorney or law firm|300 College Park Ave|100|2269|
Chase Bank|bank or credit union services and business financial service bank or credit union|2000 E 3rd St|99|2273|
University Of Dayton Bookstore|books music and video store shopping specialty store books music and video store bookstore|300 College Park Ave|75|2285|
University of Dayton|college university education place of learning college university|300 College Park Ave|98|2332|
University of Dayton Police Department|police station community and government public safety service police station|300 College Park Ave|77|2399|
Hertz Rent A Car|rental service services and business rental service vehicle rental service car rental service|1414 S Patterson Blvd|77|2409|
University of Dayton Career Services|professional service services and business professional service career counseling|208 L St|92|2410|
Marriott at the University of Dayton|hotel lodging hotel|1414 South Patterson Boulevard|97|2411|
Dewberry 1850|casual eatery food and drink casual eatery gastropub|1414 S Patterson Blvd|99|2432|
`;
const TOWNS = `
Dayton|OH|39.7589|-84.1916|4000
Dayton|TX|30.0466|-94.8852|250
Dayton|KY|39.1128|-84.4727|60
Oakwood|OH|39.7253|-84.1741|300
Kettering|OH|39.6895|-84.1688|1500
Columbus|OH|39.9612|-82.9988|30000
Columbus|GA|32.4610|-84.9877|6000
Columbus|IN|39.2014|-85.9214|1900
Columbus|NE|41.4297|-97.3684|900
Cincinnati|OH|39.1031|-84.5120|16000
Cleveland|OH|41.4993|-81.6944|15000
Cleveland|TN|35.1595|-84.8766|2200
Delaware|OH|40.2987|-83.0680|1300
Union|OH|39.8978|-84.3063|120
Springfield|OH|39.9242|-83.8088|2100
Springfield|MO|37.2090|-93.2923|7000
Springfield|IL|39.7817|-89.6501|5000
Springfield|MA|42.1015|-72.5898|4000
Kansas City|MO|39.0997|-94.5786|19000
Kansas City|KS|39.1141|-94.6275|3500
Kansas|OK|36.2014|-94.7930|40
Oklahoma City|OK|35.4676|-97.5164|22000
Oklahoma|PA|40.5809|-79.5753|30
Salt Lake City|UT|40.7608|-111.8910|15000
Jersey City|NJ|40.7178|-74.0431|7000
Union City|NJ|40.7795|-74.0238|1800
Union City|CA|37.5934|-122.0438|1500
Union|NJ|40.6976|-74.2632|1900
Carson City|NV|39.1638|-119.7674|2100
Carson|CA|33.8317|-118.2817|2600
Iowa City|IA|41.6611|-91.5302|2300
San Francisco|CA|37.7793|-122.4193|33000
San Diego|CA|32.7157|-117.1611|45000
San Jose|CA|37.3382|-121.8863|26000
Los Angeles|CA|34.0522|-118.2437|90000
Las Vegas|NV|36.1699|-115.1398|38000
Las Vegas|NM|35.5939|-105.2239|400
New York|NY|40.7128|-74.0060|120000
Buffalo|NY|42.8864|-78.8784|9000
Chicago|IL|41.8781|-87.6298|80000
Houston|TX|29.7604|-95.3698|85000
Houston|PA|40.2465|-80.2114|60
Dallas|TX|32.7767|-96.7970|48000
Austin|TX|30.2672|-97.7431|34000
Fort Worth|TX|32.7555|-97.3308|24000
San Antonio|TX|29.4241|-98.4936|37000
Paris|TX|33.6609|-95.5555|900
Philadelphia|PA|39.9526|-75.1652|36000
Pittsburgh|PA|40.4406|-79.9959|21000
Pittsburg|KS|37.4109|-94.7050|700
King of Prussia|PA|40.0893|-75.3963|1700
Reading|PA|40.3356|-75.9269|3100
Washington|DC|38.9072|-77.0369|30000
Washington|PA|40.1740|-80.2462|1200
Virginia Beach|VA|36.8529|-75.9780|12000
Richmond|VA|37.5407|-77.4360|13000
Virginia|MN|47.5233|-92.5366|400
Minneapolis|MN|44.9778|-93.2650|19000
St. Paul|MN|44.9537|-93.0900|10000
St. Louis|MO|38.6270|-90.1994|20000
Nevada|MO|37.8392|-94.3547|350
Nashville|TN|36.1627|-86.7816|28000
New Orleans|LA|29.9511|-90.0715|15000
Miami|FL|25.7617|-80.1918|42000
Miami|OK|36.8745|-94.8775|500
Daytona Beach|FL|29.2108|-81.0228|3900
Fort Lauderdale|FL|26.1224|-80.1373|19000
St. Petersburg|FL|27.7676|-82.6403|11000
The Villages|FL|28.9341|-81.9600|1600
Portland|OR|45.5152|-122.6784|27000
Portland|ME|43.6591|-70.2568|4200
Seattle|WA|47.6062|-122.3321|32000
Denver|CO|39.7392|-104.9903|35000
Colorado Springs|CO|38.8339|-104.8214|17000
Albuquerque|NM|35.0844|-106.6504|18000
Phoenix|AZ|33.4484|-112.0740|46000
Detroit|MI|42.3314|-83.0458|15000
Atlanta|GA|33.7490|-84.3880|40000
Boston|MA|42.3601|-71.0589|24000
Enterprise|AL|31.3152|-85.8552|1100
Mobile|AL|30.6954|-88.0399|8000
`;
const SIGHTS = `
Union Square|San Francisco|CA|37.7880|-122.4075
Union Square|New York|NY|40.7359|-73.9911
Fisherman's Wharf|San Francisco|CA|37.8080|-122.4177
Times Square|New York|NY|40.7580|-73.9855
RiverScape MetroPark|Dayton|OH|39.7650|-84.1890
Oregon District|Dayton|OH|39.7570|-84.1830
French Quarter|New Orleans|LA|29.9584|-90.0644
Wrigley Field|Chicago|IL|41.9484|-87.6553
45402|Dayton|OH|39.7580|-84.1900
94103|San Francisco|CA|37.7726|-122.4099
`;
const PLACES_ELSEWHERE = `
Kansas City|MO|Gold's Gym|sports and recreation gym|500 W 5th St
Kansas City|MO|Main Street Barbell|sports and recreation gym|2100 Main St
Kansas City|MO|Riverfront Fitness|sports and recreation gym|80 E 3rd St
Kansas City|MO|Corner Slice|restaurant pizza restaurant|1 Grand Blvd
Kansas City|MO|Cowtown Barbeque|restaurant barbecue restaurant|18 Vine St
Kansas City|MO|Chipotle Mexican Grill|restaurant fast food restaurant mexican restaurant|410 Main St
Kansas City|MO|Walmart Supercenter|store department store|900 Truman Rd
Kansas City|KS|Strawberry Hill Pizza|restaurant pizza restaurant|6 N 5th St
Kansas City|KS|Wyandotte Dental|health care dental clinic|700 State Ave
Kansas|OK|Pizza Barn|restaurant pizza restaurant|1 Main St
Oklahoma City|OK|Bricktown Pizza|restaurant pizza restaurant|100 E Sheridan Ave
Oklahoma City|OK|Capitol Dental|health care dental clinic|22 NW 23rd St
Oklahoma|PA|Hillside Pizza|restaurant pizza restaurant|3 Hancock Ave
Salt Lake City|UT|Temple View Hotel|hotel lodging hotel|50 S Temple
Jersey City|NJ|Grove Street Dental|health care dental clinic|11 Grove St
Union City|NJ|Bergenline Pizza|restaurant pizza restaurant|4100 Bergenline Ave
Union|NJ|Stuyvesant Pizza|restaurant pizza restaurant|1000 Stuyvesant Ave
Carson City|NV|Silver State Hotel|hotel lodging hotel|700 N Carson St
Carson|CA|South Bay Inn|hotel lodging hotel|300 E Carson St
Iowa City|IA|Hawk Tire|automotive tire shop|12 S Gilbert St
San Francisco|CA|Hilton San Francisco Union Square|hotel lodging hotel|333 O'Farrell St
San Francisco|CA|Hotel Vera|hotel lodging hotel|400 Post St
San Francisco|CA|The Beacon Grand|hotel lodging hotel|450 Powell St
San Francisco|CA|Mission Dental|health care dental clinic|2400 Mission St
San Francisco|CA|T.J. Maxx|store department store|735 Market St
San Francisco|CA|Chipotle Mexican Grill|restaurant fast food restaurant mexican restaurant|126 New Montgomery St
San Francisco|CA|Đông Phương Kitchen|restaurant vietnamese restaurant|700 Larkin St
San Francisco|CA|한국관|restaurant korean restaurant|1600 Webster St
San Francisco|CA|Walgreens|store pharmacy|825 Market St
San Diego|CA|Harbor Taqueria|restaurant mexican restaurant|12 Harbor Dr
San Jose|CA|Almaden Tire|automotive tire shop|90 Almaden Ave
Los Angeles|CA|Sunset Nails|beauty and spa nail salon|7000 Sunset Blvd
Los Angeles|CA|Echo Park Vet Clinic|pet service veterinarian|1500 Echo Park Ave
Los Angeles|CA|Hilton Los Angeles Downtown|hotel lodging hotel|711 Hope St
Los Angeles|CA|Whole Foods Market|store grocery store|788 S Grand Ave
Las Vegas|NV|Desert Rose Hotel|hotel lodging hotel|3700 Las Vegas Blvd S
Las Vegas|NV|Chipotle Mexican Grill|restaurant fast food restaurant mexican restaurant|4530 Maryland Pkwy
New York|NY|Hilton Midtown|hotel lodging hotel|1335 6th Ave
New York|NY|Hotel Edison|hotel lodging hotel|228 W 47th St
New York|NY|Village Cobbler|professional service shoe repair|14 Bleecker St
New York|NY|Whole Foods Market|store grocery store|4 Union Sq S
New York|NY|9/11 Memorial & Museum|arts and entertainment museum|180 Greenwich St
Buffalo|NY|Anchor Wings|restaurant chicken wings restaurant|1047 Main St
Chicago|IL|Loop Dental Studio|health care dental clinic|55 E Washington St
Chicago|IL|Lou's Deep Dish|restaurant pizza restaurant|439 N Wells St
Chicago|IL|Hilton Chicago|hotel lodging hotel|720 S Michigan Ave
Chicago|IL|Wrigleyville Inn|hotel lodging hotel|3600 N Clark St
Chicago|IL|Whole Foods Market|store grocery store|30 W Huron St
Houston|TX|Bayou Plumbing|home service plumbing|800 Texas Ave
Houston|TX|T.J. Maxx|store department store|5000 Westheimer Rd
Dallas|TX|Deep Ellum Tattoo|beauty and spa tattoo and piercing|2800 Elm St
Dallas|TX|911 Restoration of Dallas|home service damage restoration|1400 Irving Blvd
Austin|TX|South Congress Vet|pet service veterinarian|1300 S Congress Ave
Austin|TX|Whole Foods Market|store grocery store|525 N Lamar Blvd
Fort Worth|TX|Stockyards Hotel|hotel lodging hotel|109 E Exchange Ave
San Antonio|TX|River Walk Inn|hotel lodging hotel|112 College St
Paris|TX|Red River Dental|health care dental clinic|20 Lamar Ave
Philadelphia|PA|Rittenhouse Barber Shop|beauty and spa barber|200 S 18th St
Philadelphia|PA|Pat's Cheesesteaks|restaurant sandwich shop|1237 E Passyunk Ave
Pittsburgh|PA|Three Rivers Locksmith|home service key and locksmith|300 Liberty Ave
Pittsburgh|PA|Steel City Emergency Plumbers|home service plumbing|50 Forbes Ave
King of Prussia|PA|Gulph Road Dentistry|health care dental clinic|200 Mall Blvd
Reading|PA|Penn Square Optical|store eyewear store|400 Penn St
Washington|DC|Dupont Dry Cleaning|laundry service dry cleaning|1900 Q St NW
Washington|DC|Capitol Hill Hotel|hotel lodging hotel|200 C St SE
Washington|PA|Main Street Hotel|hotel lodging hotel|30 S Main St
Virginia Beach|VA|Oceanfront Motel|hotel lodging motel|2100 Atlantic Ave
Virginia|MN|Iron Range Dental|health care dental clinic|300 Chestnut St
Minneapolis|MN|Mill City Bikes|store bike store|400 Washington Ave S
St. Paul|MN|Summit Avenue Vet Clinic|pet service veterinarian|700 Grand Ave
St. Louis|MO|Arch City Auto Repair|automotive service automotive repair|900 Olive St
St. Louis|MO|Soulard Pizza|restaurant pizza restaurant|1700 S 9th St
Springfield|MO|Ozark Dental|health care dental clinic|400 E Walnut St
Springfield|IL|Lincoln Dental|health care dental clinic|600 E Adams St
Springfield|MA|Forest Park Dental|health care dental clinic|600 Sumner Ave
Springfield|OH|Fountain Square Dental|health care dental clinic|20 S Fountain Ave
Columbus|OH|Short North Dental|health care dental clinic|700 N High St
Columbus|OH|Hilton Columbus Downtown|hotel lodging hotel|402 N High St
Columbus|NE|Platte Valley Dental|health care dental clinic|2500 13th St
Columbus|GA|Riverwalk Dental|health care dental clinic|900 Broadway
Cincinnati|OH|Over-the-Rhine Pizza|restaurant pizza restaurant|1400 Vine St
Cincinnati|OH|Queen City Records|store music and dvd store|8 Hamilton Ave
Cleveland|OH|Lakefront Hotel|hotel lodging hotel|1 Lakeside Ave E
Delaware|OH|Sandusky Street Pizza|restaurant pizza restaurant|40 N Sandusky St
Kettering|OH|Kettering Family Dentistry|health care dental clinic|3000 Far Hills Ave
Oakwood|OH|Oakwood Florist|store florist|2300 Far Hills Ave
Nashville|TN|Broadway Boots|store shoe store|320 Broadway
New Orleans|LA|Bourbon Street Hotel|hotel lodging hotel|500 Bourbon St
New Orleans|LA|Magazine Street Po-Boys|restaurant sandwich shop|3000 Magazine St
Miami|FL|Little Havana Bakery|casual eatery bakery|1400 SW 8th St
Miami|FL|Chipotle Mexican Grill|restaurant fast food restaurant mexican restaurant|891 S Miami Ave
Daytona Beach|FL|Atlantic Sands Motel|hotel lodging motel|1200 N Atlantic Ave
Fort Lauderdale|FL|Las Olas Hotel|hotel lodging hotel|620 E Las Olas Blvd
St. Petersburg|FL|Pier Side Hotel|hotel lodging hotel|600 2nd Ave NE
The Villages|FL|Lake Sumter Pharmacy|store pharmacy|1000 Old Mill Run
Portland|OR|Stumptown Bikes|store bike store|1100 SE Division St
Portland|ME|Old Port Lobster|restaurant seafood restaurant|50 Wharf St
Seattle|WA|Pike Street Coffee|cafe coffee shop|1500 Pike Pl
Denver|CO|Mile High Movers|home service mover|2000 Blake St
Colorado Springs|CO|Garden of the Gods Inn|hotel lodging hotel|2900 W Colorado Ave
Albuquerque|NM|Route 66 Diner|restaurant diner|1405 Central Ave NE
Phoenix|AZ|Saguaro Air Conditioning|home service hvac service|3000 N Central Ave
Detroit|MI|Corktown Barber|beauty and spa barber|1400 Michigan Ave
Atlanta|GA|Peachtree Law Group|professional service attorney or law firm|191 Peachtree St NE
Boston|MA|Back Bay Florist|store florist|200 Newbury St
Enterprise|AL|Boll Weevil Diner|restaurant diner|100 S Main St
Mobile|AL|Azalea Inn|hotel lodging hotel|100 Government St
`;
const SAID_EVERYWHERE = "mcdonalds starbucks walgreens walmart wendys chipotle hilton marriott kroger subway target enterprise hertz pizza dental dentist hotel plumbing bakery";
const METERS_A_DEGREE = 111_320;
const DAYTON = { town: "Dayton", state: "OH", lat: 39.7589, lon: -84.1916 } as const;
const CODES: Readonly<Record<string, string>> = {
  AL: "251", AZ: "602", CA: "415", CO: "303", DC: "202", FL: "305", GA: "404", IA: "319", IL: "312", KS: "913", LA: "504", MA: "617", ME: "207", MI: "313", MN: "612",
  MO: "816", NE: "402", NJ: "201", NM: "505", NV: "702", NY: "212", OH: "614", OK: "405", OR: "503", PA: "215", TN: "615", TX: "214", UT: "801", VA: "757", WA: "206",
};

const rowsOf = (text: string): readonly (readonly string[])[] => text.trim().split("\n").map((line) => line.split("|"));
const phone = (code: string, at: number): string => `+1${code}555${String(1000 + at)}`;

export function sloppyPlaces(): readonly string[] {
  const towns = rowsOf(TOWNS).map(([name = "", state = "", lat, lon, size]) => ({ name, town: name, state, lat: Number(lat), lon: Number(lon), is_town: 1, size: Number(size) }));
  const sights = rowsOf(SIGHTS).map(([name = "", town = "", state = "", lat, lon]) => ({ name, town, state, lat: Number(lat), lon: Number(lon), is_town: /^\d+$/.test(name) ? 1 : 0, size: 0 }));
  const around = rowsOf(PLACES_AROUND_DAYTON).map(([name = "", kind = "", street = "", sure, meters, code = ""], at) => ({
    ...DAYTON,
    name,
    kind,
    street,
    sure: Number(sure),
    phone: phone(code === "" ? "937" : code, at),
    lat: DAYTON.lat + Number(meters) / METERS_A_DEGREE,
  }));
  const elsewhere = rowsOf(PLACES_ELSEWHERE).map(([town = "", state = "", name = "", kind = "", street = ""], at) => {
    const { lat = 0, lon = 0 } = towns.find((other) => other.name === town && other.state === state) ?? {};
    return { name, kind, street, town, state, lat: lat + (at % 9) * 0.001, lon, sure: 90, phone: phone(CODES[state] ?? "", at) };
  });
  const places = [...around, ...elsewhere];
  return [
    ...[...towns, ...sights].map((area) => sql("areas", { ...area, said: saidAs(area.name) })),
    ...places.map((place) => sql("places", { ...place, said: saidAs(place.name) })),
    ...wordRows(places, SAID_EVERYWHERE.split(" ")),
  ];
}
